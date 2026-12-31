//! Work on a thread of its own, held to a memory and a time that it can't go past.
//!
//! Tree-sitter can take gigabytes in one step that calls nothing back, so the limits are checked
//! where it can't help but call: in its allocator. Work past a limit gives its memory back, and its
//! thread sleeps until the process ends, since nothing can unwind through C.
//!
//! This is the only unsafe code of the workspace's crates.

use std::{
    alloc::{self, Layout},
    cell::Cell,
    ffi::c_void,
    io, panic, ptr,
    sync::{Once, mpsc},
    thread::{self, Builder},
    time::Instant,
};

use tree_sitter::Allocator;

/// What a piece of work can take.
#[derive(Clone, Copy)]
pub struct Allowance {
    /// The bytes Tree-sitter can hold for it.
    pub memory: usize,
    pub until: Instant,
}

/// Why a piece of work gave nothing.
pub enum Stop {
    Memory,
    Time,
    /// The system gave no thread to work on.
    NoThread(io::ErrorKind),
}

/// Does the work on a new thread with a stack of this many bytes, and waits for it.
///
/// # Panics
///
/// When the work does.
pub fn within<T: Send + 'static>(
    allowance: Allowance,
    stack: usize,
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, Stop> {
    install();
    let (answer, answered) = mpsc::channel();
    let working = Builder::new()
        .stack_size(stack)
        .spawn(move || {
            let refusal = answer.clone();
            let account = Account::open(allowance, move |stop| {
                // The other end waits for as long as the work runs.
                let _ = refusal.send(Err(stop));
            });
            let done = work();
            // What the work leaves, like a tree, is freed on any thread.
            drop(account);
            let _ = answer.send(Ok(done));
        })
        .map_err(|error| Stop::NoThread(error.kind()))?;
    answered.recv().unwrap_or_else(|_| {
        let panicked = working
            .join()
            .expect_err("work that gives no answer panicked");
        panic::resume_unwind(panicked)
    })
}

/// How many blocks the work takes between two looks at the clock.
const BLOCKS_PER_LOOK: usize = 4096;

/// What one piece of work holds. Only its own thread touches it.
struct Ledger {
    allowance: Allowance,
    held: usize,
    /// The blocks taken so far, freed ones included.
    taken: usize,
    /// The newest block it holds, which leads to all the others.
    newest: *mut Block,
    refuse: Option<Box<dyn FnOnce(Stop)>>,
}

/// What stands before each block Tree-sitter gets. Its size is a multiple of its alignment, so the
/// block after it has `malloc`'s alignment too.
#[repr(C, align(16))]
struct Block {
    /// The bytes after this header.
    size: usize,
    /// The work that holds the block, or null when none does.
    ledger: *mut Ledger,
    newer: *mut Block,
    older: *mut Block,
}

const HEADER: usize = size_of::<Block>();

thread_local! {
    /// The work this thread is doing, or null.
    static LEDGER: Cell<*mut Ledger> = const { Cell::new(ptr::null_mut()) };
}

/// Counts what this thread takes from Tree-sitter's allocator, until it's dropped.
struct Account(*mut Ledger);

impl Account {
    fn open(allowance: Allowance, refuse: impl FnOnce(Stop) + 'static) -> Self {
        let ledger = Box::into_raw(Box::new(Ledger {
            allowance,
            held: 0,
            taken: 0,
            newest: ptr::null_mut(),
            refuse: Some(Box::new(refuse)),
        }));
        LEDGER.set(ledger);
        Self(ledger)
    }
}

impl Drop for Account {
    /// Lets go of every block the work still holds, without freeing it.
    fn drop(&mut self) {
        LEDGER.set(ptr::null_mut());
        // SAFETY: `open` made the ledger with `Box`, and this is its only owner. Its blocks are
        // live, since a freed one leaves the list, and no other thread has them yet.
        unsafe {
            let ledger = Box::from_raw(self.0);
            let mut block = ledger.newest;
            while !block.is_null() {
                (*block).ledger = ptr::null_mut();
                block = (*block).older;
            }
        }
    }
}

/// Makes Tree-sitter use the allocator of this module, for the whole process.
fn install() {
    static INSTALLED: Once = Once::new();
    INSTALLED.call_once(|| {
        // SAFETY: The four functions keep `malloc`'s promises, alignment included, and never return
        // null. Every parse of the process comes through `within`, so Tree-sitter holds no block of
        // another allocator. A `Language` made earlier is static data, and has no block.
        unsafe {
            tree_sitter::set_allocator(Some(Allocator {
                malloc,
                calloc,
                realloc,
                free,
            }));
        }
    });
}

unsafe extern "C" fn malloc(size: usize) -> *mut c_void {
    take(size, |layout| {
        // SAFETY: The layout holds a header, so it isn't empty.
        unsafe { alloc::alloc(layout) }
    })
}

unsafe extern "C" fn calloc(count: usize, size: usize) -> *mut c_void {
    // A product that doesn't fit is past every limit, and has no layout either.
    take(count.saturating_mul(size), |layout| {
        // SAFETY: The layout holds a header, so it isn't empty.
        unsafe { alloc::alloc_zeroed(layout) }
    })
}

unsafe extern "C" fn realloc(content: *mut c_void, size: usize) -> *mut c_void {
    if content.is_null() {
        // SAFETY: `malloc` asks nothing of its caller.
        return unsafe { malloc(size) };
    }
    // SAFETY: Tree-sitter gives back only what these functions gave it, so a header stands before
    // the content. The block leaves its list before it moves, so nothing points at its old place.
    unsafe {
        let block = content.cast::<Block>().sub(1);
        // Before the block leaves the list, since a refusal frees what's in there.
        check(size.saturating_sub((*block).size));
        let old = layout((*block).size);
        let new = layout(size);
        unlink(block);
        let moved = alloc::realloc(block.cast(), old, new.size());
        link(moved, size, new)
    }
}

unsafe extern "C" fn free(content: *mut c_void) {
    if content.is_null() {
        return;
    }
    // SAFETY: Tree-sitter gives back only what these functions gave it, once.
    unsafe {
        let block = content.cast::<Block>().sub(1);
        unlink(block);
        alloc::dealloc(block.cast(), layout((*block).size));
    }
}

/// Takes a block for this many bytes of content.
fn take(size: usize, allocate: impl FnOnce(Layout) -> *mut u8) -> *mut c_void {
    check(size.saturating_add(HEADER));
    let layout = layout(size);
    // SAFETY: The block has this layout and is new, so it's in no list.
    unsafe { link(allocate(layout), size, layout) }
}

/// The layout of a block for this many bytes of content.
fn layout(size: usize) -> Layout {
    size.checked_add(HEADER)
        .and_then(|whole| Layout::from_size_align(whole, align_of::<Block>()).ok())
        .expect("Tree-sitter asks for a block that memory can hold")
}

/// Writes a block's header, counts the block for the work this thread does, and gives its content.
///
/// # Safety
///
/// The block is null or has this layout, and is in no list.
unsafe fn link(block: *mut u8, size: usize, layout: Layout) -> *mut c_void {
    if block.is_null() {
        alloc::handle_alloc_error(layout);
    }
    let block = block.cast::<Block>();
    let ledger = LEDGER.get();
    // SAFETY: The block starts with room for a header, aligned for it. A ledger this thread's cell
    // holds is live, and only this thread uses it and its blocks.
    unsafe {
        let mut older = ptr::null_mut();
        if !ledger.is_null() {
            older = (*ledger).newest;
            (*ledger).newest = block;
            (*ledger).held += layout.size();
            if !older.is_null() {
                (*older).newer = block;
            }
        }
        block.write(Block {
            size,
            ledger,
            newer: ptr::null_mut(),
            older,
        });
        block.add(1).cast()
    }
}

/// Takes a block out of the list of the work that holds it, if any does.
///
/// # Safety
///
/// The block is live, and this thread is the one whose work holds it.
unsafe fn unlink(block: *mut Block) {
    // SAFETY: A block that names a ledger is in that ledger's list, whose blocks are all live.
    unsafe {
        let Block {
            size,
            ledger,
            newer,
            older,
        } = block.read();
        if ledger.is_null() {
            return;
        }
        (*ledger).held -= size + HEADER;
        if newer.is_null() {
            (*ledger).newest = older;
        } else {
            (*newer).older = older;
        }
        if !older.is_null() {
            (*older).newer = newer;
        }
    }
}

/// Doesn't return when the work this thread does can't take this many bytes more, or is out of time.
fn check(more: usize) {
    let ledger = LEDGER.get();
    if ledger.is_null() {
        return;
    }
    // SAFETY: A ledger this thread's cell holds is live, and only this thread uses it.
    unsafe {
        (*ledger).taken += 1;
        let Allowance { memory, until } = (*ledger).allowance;
        if (*ledger).held.saturating_add(more) > memory {
            refuse(ledger, Stop::Memory);
        }
        if (*ledger).taken.is_multiple_of(BLOCKS_PER_LOOK) && Instant::now() >= until {
            refuse(ledger, Stop::Time);
        }
    }
}

/// Ends the work of this thread: frees all it holds, says why, and never returns to it.
///
/// # Safety
///
/// The ledger is the one this thread's cell holds.
unsafe fn refuse(ledger: *mut Ledger, stop: Stop) -> ! {
    LEDGER.set(ptr::null_mut());
    // SAFETY: The blocks in the list are live. The work never resumes, so nothing reads them again,
    // and nobody else has one, since the work hasn't answered.
    let tell = unsafe {
        let mut block = (*ledger).newest;
        while !block.is_null() {
            let Block { size, older, .. } = block.read();
            alloc::dealloc(block.cast(), layout(size));
            block = older;
        }
        (*ledger).refuse.take()
    };
    if let Some(tell) = tell {
        tell(stop);
    }
    loop {
        thread::park();
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    const MIB: usize = 1024 * 1024;

    /// Takes a block and gives it back, this many times, and calls nothing else.
    fn churn(allowance: Allowance, times: usize) -> Result<(), Stop> {
        within(allowance, MIB, move || {
            for _ in 0..times {
                // SAFETY: The block came from `malloc`, and is freed once.
                unsafe { free(malloc(MIB)) };
            }
        })
    }

    #[test]
    fn work_that_only_takes_blocks_stops_at_its_time() {
        let allowance = Allowance {
            memory: 2 * MIB,
            until: Instant::now(),
        };
        assert!(churn(allowance, BLOCKS_PER_LOOK - 1).is_ok());
        assert!(matches!(churn(allowance, BLOCKS_PER_LOOK), Err(Stop::Time)));
    }

    #[test]
    fn a_freed_block_counts_no_more() {
        let allowance = Allowance {
            memory: 2 * MIB,
            until: Instant::now() + Duration::from_mins(1),
        };
        assert!(churn(allowance, 100).is_ok());
    }

    #[test]
    fn a_block_that_grows_past_the_memory_stops_the_work() {
        let allowance = Allowance {
            memory: 2 * MIB,
            until: Instant::now() + Duration::from_mins(1),
        };
        let grown = within(allowance, MIB, || {
            // SAFETY: Each block came from these functions, and is freed once.
            unsafe { free(realloc(malloc(MIB), 3 * MIB)) };
        });
        assert!(matches!(grown, Err(Stop::Memory)));
    }
}
