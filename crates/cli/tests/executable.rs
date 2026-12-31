//! The built executable, over real pipes: `mergemap-engine`, and `examples/with-adapter.rs`, the
//! same one with two adapters for a made-up language.

use std::{
    collections::BTreeSet,
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io::{self, ErrorKind, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus, Stdio},
    thread,
    time::{Duration, Instant},
};

use mergemap_contracts::AnalyzerMessage;
use serde_json::{Value, json};

const ENGINE: &str = env!("CARGO_BIN_EXE_mergemap-engine");
const CANCEL_LIMIT: Duration = Duration::from_secs(1);
/// A word that only the source holds.
const MARKER: &str = "s3cr3t-source";

/// Cargo builds the examples beside the binary for `cargo test -p mergemap-cli`.
fn with_adapter() -> PathBuf {
    let example = Path::new(ENGINE)
        .with_file_name("examples")
        .join("with-adapter");
    assert!(
        example.exists(),
        "{example:?} isn't built. Run the tests without `--test`."
    );
    example
}

struct Answer {
    status: ExitStatus,
    stdout: String,
    stderr: String,
}

impl Answer {
    fn messages(&self) -> Vec<Value> {
        let lines = self.stdout.lines();
        lines
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }

    fn of_type(&self, kind: &str) -> Vec<Value> {
        let mut messages = self.messages();
        messages.retain(|message| message["type"] == kind);
        messages
    }

    #[track_caller]
    fn assert_answered(&self) {
        assert_eq!(
            self.status.code(),
            Some(0),
            "{}{}",
            self.stdout,
            self.stderr
        );
        assert_eq!(self.messages().last().unwrap()["type"], "complete");
        assert_eq!(self.stderr, "");
    }

    /// Nothing but one `failed` message came out, and its reason is on stderr too.
    #[track_caller]
    fn assert_failed(&self, reason: &str) {
        assert_eq!(
            self.status.code(),
            Some(1),
            "{}{}",
            self.stdout,
            self.stderr
        );
        let messages = self.messages();
        assert_eq!(messages.len(), 1, "{}", self.stdout);
        assert_eq!(messages[0]["type"], "failed");
        let message = messages[0]["message"].as_str().unwrap();
        assert!(message.contains(reason), "{message}");
        assert_eq!(self.stderr, format!("mergemap-engine: {message}\n"));
    }
}

fn start(program: impl AsRef<Path>) -> Child {
    Command::new(program.as_ref())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap()
}

fn finish(child: Child) -> Answer {
    let output = child.wait_with_output().unwrap();
    Answer {
        status: output.status,
        stdout: String::from_utf8(output.stdout).unwrap(),
        stderr: String::from_utf8(output.stderr).unwrap(),
    }
}

fn run(program: impl AsRef<Path>, input: &str) -> Answer {
    let mut child = start(program);
    // The engine prints nothing but `failed` before the input ends, so this can't block it. It
    // may stop reading early, and close the pipe.
    let _ = child.stdin.take().unwrap().write_all(input.as_bytes());
    finish(child)
}

fn lines(messages: &[Value]) -> String {
    messages
        .iter()
        .map(|message| format!("{message}\n"))
        .collect()
}

fn blob(digit: char) -> String {
    digit.to_string().repeat(40)
}

/// A blob for a text. Two texts never share one, since the engine reads each blob once.
fn blob_of(text: &str) -> String {
    let mut hasher = DefaultHasher::new();
    text.hash(&mut hasher);
    format!("{:040x}", hasher.finish())
}

fn analyze() -> Value {
    json!({ "type": "analyze", "requestId": "req_1", "protocolVersion": 1, "base": blob('a'), "head": blob('b') })
}

fn file(id: &str, side: &str, path: &str, content: &str) -> Value {
    json!({ "type": "file", "requestId": "req_1", "fileId": id, "side": side, "path": path, "blob": blob('d'), "content": content })
}

fn chunk(id: &str, side: &str, index: u32, last: bool, data: &str) -> Value {
    json!({ "type": "source", "requestId": "req_1", "fileId": id, "side": side, "index": index, "last": last, "data": data })
}

fn end(files: usize) -> Value {
    json!({ "type": "end", "requestId": "req_1", "files": files })
}

fn cancel() -> Value {
    json!({ "type": "cancel", "requestId": "req_1" })
}

/// A whole request of text files, each `(id, side, path, text)`.
fn request(files: &[(&str, &str, &str, &str)]) -> String {
    let mut messages = vec![analyze()];
    for (id, side, path, text) in files {
        let mut announced = file(id, side, path, "text");
        announced["blob"] = json!(blob_of(text));
        messages.push(announced);
        messages.push(chunk(id, side, 0, true, text));
    }
    messages.push(end(files.len()));
    lines(&messages)
}

#[test]
fn answers_every_file() {
    let input = lines(&[
        analyze(),
        file("added", "new", "src/added.txt", "text"),
        chunk("added", "new", 0, true, "text\n"),
        file("removed", "old", "src/removed.txt", "text"),
        chunk("removed", "old", 0, true, "text\n"),
        file("renamed", "old", "src/before.txt", "text"),
        chunk("renamed", "old", 0, true, "text\n"),
        file("renamed", "new", "src/after.txt", "text"),
        chunk("renamed", "new", 0, true, "text\n"),
        file("binary", "new", "logo.png", "binary"),
        file("empty", "new", "empty.txt", "text"),
        chunk("empty", "new", 0, true, ""),
        file("unknown", "new", "data.zzz", "text"),
        chunk("unknown", "new", 0, true, "?"),
        file("large", "new", "large.json", "truncated"),
        file("hidden", "old", "hidden.txt", "inaccessible"),
        end(9),
    ]);
    let answer = run(ENGINE, &input);
    answer.assert_answered();

    let coverage = answer.of_type("coverage");
    assert_eq!(coverage.len(), 9, "one record for each file and side");
    let answered: Vec<(&str, &str)> = coverage
        .iter()
        .map(|message| {
            let id = message["coverage"]["scope"]["fileId"].as_str().unwrap();
            (id, message["side"].as_str().unwrap())
        })
        .collect();
    let sent = [
        ("added", "new"),
        ("removed", "old"),
        ("renamed", "old"),
        ("renamed", "new"),
        ("binary", "new"),
        ("empty", "new"),
        ("unknown", "new"),
        ("large", "new"),
        ("hidden", "old"),
    ];
    assert_eq!(answered, sent);
    let reasons = [
        (0, "No adapter"),
        (4, "binary"),
        (7, "too large"),
        (8, "isn't available"),
    ];
    for message in &coverage {
        let capabilities = &message["coverage"]["capabilities"];
        assert_eq!(capabilities["repository"], json!({ "status": "available" }));
        for name in ["syntax", "semantics", "framework"] {
            assert_eq!(capabilities[name]["status"], "unavailable", "{message}");
            assert_ne!(capabilities[name]["reason"].as_str().unwrap(), "");
        }
    }
    for (position, words) in reasons {
        let reason = &coverage[position]["coverage"]["capabilities"]["syntax"]["reason"];
        assert!(reason.as_str().unwrap().contains(words), "{reason}");
    }
    assert_eq!(
        answer.messages().len(),
        10,
        "coverage and `complete`, and nothing else"
    );
}

#[test]
fn answers_a_request_with_no_files() {
    let answer = run(ENGINE, &request(&[]));
    answer.assert_answered();
    assert_eq!(answer.messages().len(), 1);
}

#[test]
fn names_each_file_and_side() {
    let input = request(&[
        // Two files with one blob, then one path with another text on each side.
        ("copy_1", "new", "one.toy", "def same\n"),
        ("copy_2", "new", "two.toy", "def same\n"),
        ("changed", "old", "changed.toy", "def before\n"),
        ("changed", "new", "changed.toy", "def after\n"),
    ]);
    let answer = run(with_adapter(), &input);
    answer.assert_answered();
    let mut facts = answer.of_type("facts");
    facts.retain(|message| message["producer"]["id"] == "toy");
    let named: Vec<_> = facts
        .iter()
        .map(|message| {
            let field = |name: &str| message[name].as_str().unwrap();
            let declared = message["declarations"][0]["name"].as_str().unwrap();
            (field("fileId"), field("side"), declared)
        })
        .collect();
    let expected = [
        ("copy_1", "new", "same"),
        ("copy_2", "new", "same"),
        ("changed", "old", "before"),
        ("changed", "new", "after"),
    ];
    assert_eq!(named, expected);
}

/// A request of one `.toy` file, in these chunks.
fn chunked(chunks: &[&str]) -> String {
    let mut messages = vec![analyze(), file("a", "new", "a.toy", "text")];
    for (index, data) in chunks.iter().enumerate() {
        let last = index + 1 == chunks.len();
        messages.push(chunk("a", "new", u32::try_from(index).unwrap(), last, data));
    }
    messages.push(end(1));
    lines(&messages)
}

#[test]
fn joins_chunks() {
    let whole = run(with_adapter(), &chunked(&["def aé🦀b\r\nnote c\n"]));
    whole.assert_answered();
    assert_eq!(
        whole.of_type("facts")[1]["declarations"][0]["name"],
        "aé🦀b"
    );
    for chunks in [
        &["def aé", "🦀b\r\nnote c\n"][..],
        &["def aé🦀", "b\r\nnote c\n"],
        &["def a", "é", "🦀", "b\r", "\nnote c\n"],
        &["", "def aé🦀b\r\nnote c\n", ""],
    ] {
        let split = run(with_adapter(), &chunked(chunks));
        split.assert_answered();
        assert_eq!(split.stdout, whole.stdout, "{chunks:?}");
    }
}

#[test]
fn refuses_chunks_out_of_order() {
    let source = |index, last| chunk("a", "new", index, last, "x");
    for (case, chunks) in [
        ("missing", vec![source(0, false), source(2, true)]),
        ("missing the first", vec![source(1, true)]),
        (
            "repeated",
            vec![source(0, false), source(0, false), source(1, true)],
        ),
        ("swapped", vec![source(1, false), source(0, true)]),
        ("after the last", vec![source(0, true), source(1, true)]),
        ("of another file", vec![chunk("b", "new", 0, true, "x")]),
        ("of the other side", vec![chunk("a", "old", 0, true, "x")]),
        ("missing the last", vec![source(0, false)]),
    ] {
        let mut messages = vec![analyze(), file("a", "new", "a.ts", "text")];
        messages.extend(chunks);
        messages.push(end(1));
        at_case(case);
        run(ENGINE, &lines(&messages)).assert_failed("out of order");
    }
    let binary = [
        analyze(),
        file("a", "new", "a.png", "binary"),
        source(0, true),
        end(1),
    ];
    run(ENGINE, &lines(&binary)).assert_failed("out of order");
}

/// Names the case a failing test was at.
fn at_case(case: &str) {
    eprintln!("case: {case}");
}

#[test]
fn refuses_a_cut_request() {
    let whole = lines(&[
        analyze(),
        file("a", "new", "a.ts", "text"),
        chunk("a", "new", 0, false, "one\n"),
        chunk("a", "new", 1, true, "two\n"),
        end(1),
    ]);
    let ends: Vec<usize> = whole.match_indices('\n').map(|(at, _)| at + 1).collect();
    for (case, length) in [
        ("after `analyze`", ends[0]),
        ("after `file`", ends[1]),
        ("inside the file", ends[2]),
        ("before `end`", ends[3]),
    ] {
        at_case(case);
        run(ENGINE, &whole[..length]).assert_failed("ended before the request did");
    }
    run(ENGINE, &whole[..ends[4] - 5]).assert_failed("Line 5 ends before its JSON does");

    let announced = [analyze(), file("a", "new", "a.ts", "text"), end(1)];
    run(ENGINE, &lines(&announced)).assert_failed("chunk 0 of the file \"a\" comes next");
    for count in [0, 2] {
        let miscounted = [analyze(), file("a", "new", "a.png", "binary"), end(count)];
        run(ENGINE, &lines(&miscounted)).assert_failed("The request ends after 1 files");
    }
}

#[test]
fn refuses_a_bad_line() {
    let bad = [
        ("not JSON", "{oops\n".to_owned(), "isn't valid JSON"),
        (
            "an unknown type",
            lines(&[json!({ "type": "hello", "requestId": "req_1" })]),
            "isn't a message this engine reads",
        ),
        (
            "an empty line",
            "\n".to_owned(),
            "ends before its JSON does",
        ),
    ];
    for (case, line, reason) in &bad {
        at_case(case);
        // Before `analyze`, nothing but an unknown type has a request ID to answer.
        let first = run(ENGINE, line);
        assert_eq!(first.status.code(), Some(1));
        assert!(first.stderr.contains(reason), "{}", first.stderr);
        assert!(!first.stderr.contains("panic"), "{}", first.stderr);
        assert!(!first.stdout.contains("complete"));

        run(
            ENGINE,
            &format!("{}{line}{}", lines(&[analyze()]), lines(&[end(0)])),
        )
        .assert_failed(reason);
    }

    let mut other_version = analyze();
    other_version["protocolVersion"] = json!(2);
    // Another version can have another shape, and still gets the version error.
    other_version.as_object_mut().unwrap().remove("base");
    run(ENGINE, &lines(&[other_version.clone()]))
        .assert_failed("This request uses protocol version 2, and this engine reads version 1.");
    run(ENGINE, &lines(&[analyze(), other_version])).assert_failed("isn't a message");

    let no_id = run(ENGINE, "{\"type\":\"analyze\",\"protocolVersion\":2}\n");
    assert_eq!(no_id.stdout, "");
    assert_eq!(no_id.stderr, "mergemap-engine: Line 1 has no request ID.\n");
    let nothing = run(ENGINE, "");
    assert_eq!(
        (nothing.status.code(), nothing.stdout.as_str()),
        (Some(1), "")
    );
}

#[test]
fn stops_at_the_line_limit() {
    let mut child = start(ENGINE);
    let mut input = child.stdin.take().unwrap();
    let block = [b'a'; 64 * 1024];
    let mut written = 0;
    let error = loop {
        match input.write(&block) {
            Ok(count) => written += count,
            Err(error) => break error,
        }
        assert!(written < 2 * 1024 * 1024, "the engine still reads the line");
    };
    assert_eq!(error.kind(), ErrorKind::BrokenPipe);
    let answer = finish(child);
    assert_eq!(answer.status.code(), Some(1));
    assert_eq!(
        answer.stderr,
        "mergemap-engine: Line 1 is over the line limit of 1048576 bytes.\n"
    );
}

/// Waits for a process to end, and fails when it takes longer than the limit.
fn wait_within(child: &mut Child, limit: Duration) {
    let started = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if started.elapsed() > limit {
            child.kill().unwrap();
            panic!("the engine still runs after {limit:?}");
        }
        thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn stops_on_cancel() {
    let spinning = request(&[("a", "new", "a.toy", "spin\n")]);
    let unfinished = &spinning[..spinning.trim_end().rfind('\n').unwrap() + 1];
    for (case, input) in [("after `end`", &*spinning), ("before `end`", unfinished)] {
        at_case(case);
        let mut child = start(with_adapter());
        // It stays open, so only the cancel can end the process.
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(input.as_bytes()).unwrap();
        thread::sleep(Duration::from_millis(200));
        assert!(child.try_wait().unwrap().is_none(), "the adapter returned");
        stdin.write_all(lines(&[cancel()]).as_bytes()).unwrap();
        wait_within(&mut child, CANCEL_LIMIT);
        finish(child).assert_failed("The request was cancelled.");
        drop(stdin);
    }
}

#[test]
fn stops_on_cancel_when_nobody_reads_its_output() {
    let paths: Vec<String> = (0..2000).map(|n| format!("{n}.txt")).collect();
    let files: Vec<_> = paths
        .iter()
        .map(|path| (&**path, "new", &**path, ""))
        .collect();
    let mut child = start(ENGINE);
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(request(&files).as_bytes()).unwrap();
    // Wait for the first byte of the answer, then for the pipe to fill behind it.
    let mut first = [0];
    child
        .stdout
        .as_mut()
        .unwrap()
        .read_exact(&mut first)
        .unwrap();
    thread::sleep(Duration::from_millis(300));
    assert!(
        child.try_wait().unwrap().is_none(),
        "the output fit in the pipe"
    );
    stdin.write_all(lines(&[cancel()]).as_bytes()).unwrap();
    wait_within(&mut child, CANCEL_LIMIT);
    let answer = finish(child);
    assert_eq!(answer.status.code(), Some(1));
    assert!(!answer.stdout.contains("\"complete\""));
}

#[test]
fn keeps_stdout_for_the_protocol() {
    let crashing = format!("def {MARKER}\ncrash\n");
    let input = request(&[
        ("a", "new", "a.toy", &crashing),
        ("b", "new", "b.toy", "def fine\n"),
    ]);
    let answer = run(with_adapter(), &input);
    assert_eq!(answer.status.code(), Some(0), "{}", answer.stderr);
    for line in answer.stdout.lines() {
        serde_json::from_str::<AnalyzerMessage>(line).unwrap();
    }
    let errors: Vec<&str> = answer.stderr.lines().collect();
    assert_eq!(errors.len(), 2, "{}", answer.stderr);
    assert_eq!(errors[0], "toy: about to crash");
    assert!(errors[1].starts_with("mergemap-engine: stopped unexpectedly at "));
    assert!(errors[1].contains("with-adapter.rs"), "{}", errors[1]);
    // The failed file has no facts, so the marker is nowhere in the output either.
    assert!(!answer.stdout.contains(MARKER) && !answer.stderr.contains(MARKER));

    for bad in [
        json!({ "type": MARKER, "requestId": "req_1" }).to_string(),
        json!({ "type": "source", "requestId": "req_1", "last": MARKER }).to_string(),
        format!("{{\"type\":\"source\",\"data\":\"{MARKER}\" oops"),
        format!("{{\"type\":\"source\",\"data\":\"\\q{MARKER}\"}}"),
    ] {
        let answer = run(ENGINE, &format!("{}{bad}\n", lines(&[analyze()])));
        answer.assert_failed("Line 2");
        assert!(!answer.stdout.contains(MARKER) && !answer.stderr.contains(MARKER));
    }
}

/// Runs a program whose standard error nobody can read any more.
fn run_with_closed_stderr(program: impl AsRef<Path>, input: &str) -> Answer {
    let (reader, writer) = io::pipe().unwrap();
    drop(reader);
    let mut child = Command::new(program.as_ref())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(writer)
        .spawn()
        .unwrap();
    let _ = child.stdin.take().unwrap().write_all(input.as_bytes());
    finish(child)
}

#[test]
fn answers_with_standard_error_closed() {
    let input = request(&[
        ("a", "new", "a.toy", "break\n"),
        ("b", "new", "b.toy", "def q"),
    ]);
    let closed = run_with_closed_stderr(with_adapter(), &input);
    assert_eq!(closed.status.code(), Some(0), "{:?}", closed.status);
    assert_eq!(closed.stdout, run(with_adapter(), &input).stdout);
    assert_eq!(closed.of_type("coverage").len(), 2);

    let before = run_with_closed_stderr(ENGINE, "{bad\n");
    assert_eq!(before.status.code(), Some(1), "{:?}", before.status);
    assert_eq!(before.stdout, "");
    let after = run_with_closed_stderr(ENGINE, &format!("{}{{bad\n", lines(&[analyze()])));
    assert_eq!(after.status.code(), Some(1), "{:?}", after.status);
    assert_eq!(after.messages()[0]["type"], "failed");
}

/// More files an adapter panics on than a pipe holds lines for, each `(path, text)`. No two texts
/// are the same, or the adapter would read only one of them.
fn breaking_files() -> Vec<(String, String)> {
    (0..3000)
        .map(|n| (format!("{n}.toy"), format!("break\n{n}\n")))
        .collect()
}

#[test]
fn answers_with_standard_error_full_and_unread() {
    let breaking = breaking_files();
    let files: Vec<_> = breaking
        .iter()
        .map(|(path, text)| (&**path, "new", &**path, &**text))
        .collect();
    let mut child = start(with_adapter());
    child
        .stdin
        .take()
        .unwrap()
        .write_all(request(&files).as_bytes())
        .unwrap();
    let mut stdout = child.stdout.take().unwrap();
    let reader = thread::spawn(move || {
        let mut answer = String::new();
        stdout.read_to_string(&mut answer).unwrap();
        answer
    });
    wait_within(&mut child, Duration::from_secs(20));
    assert_eq!(child.wait().unwrap().code(), Some(0));
    let answer = reader.join().unwrap();
    assert_eq!(
        answer.matches("\"type\":\"coverage\"").count(),
        breaking.len()
    );
}

#[test]
fn stops_on_cancel_with_standard_error_full_and_unread() {
    let breaking = breaking_files();
    let mut files: Vec<_> = breaking
        .iter()
        .map(|(path, text)| (&**path, "new", &**path, &**text))
        .collect();
    files.push(("spin", "new", "spin.toy", "spin\n"));
    let mut child = start(with_adapter());
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(request(&files).as_bytes()).unwrap();
    thread::sleep(Duration::from_millis(500));
    stdin.write_all(lines(&[cancel()]).as_bytes()).unwrap();
    wait_within(&mut child, CANCEL_LIMIT);
    let answer = finish(child);
    assert_eq!(answer.status.code(), Some(1));
    assert_eq!(
        answer.messages()[0]["message"],
        "The request was cancelled."
    );
}

#[test]
fn passes_on_what_an_adapter_reports() {
    let files = [
        (
            "a",
            "new",
            "a.toy",
            "def x\nuse b\nmaybe b\nuse b\nuse gone\nnote careful\n",
        ),
        ("b", "new", "b.toy", ""),
        ("c", "new", "c.txt", "use b\n"),
    ];
    let answer = run(with_adapter(), &request(&files));
    answer.assert_answered();

    let facts = answer.of_type("facts");
    let of_a = facts
        .iter()
        .find(|message| message["fileId"] == "a" && message["producer"]["id"] == "toy")
        .unwrap();
    assert_eq!(of_a["producer"], json!({ "id": "toy", "version": "1.0.0" }));
    assert_eq!(
        of_a["declarations"],
        json!([{ "name": "x", "kind": "value", "span": { "start": 0, "end": 5 } }])
    );
    assert_eq!(of_a["references"].as_array().unwrap().len(), 4);
    let edges = of_a["edges"].as_array().unwrap();
    assert_eq!(edges.len(), 3, "{edges:?}");
    let ids: BTreeSet<&str> = edges
        .iter()
        .map(|it| it["edge"]["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids.len(), 3);
    let to_b = json!({ "kind": "file", "fileId": "b" });
    for (status, target, spans) in [
        (
            "resolved",
            &to_b,
            json!([{ "start": 6, "end": 11 }, { "start": 20, "end": 25 }]),
        ),
        ("candidate", &to_b, json!([{ "start": 12, "end": 19 }])),
        (
            "unresolved",
            &json!({ "kind": "unresolved", "reference": "gone" }),
            json!([{ "start": 26, "end": 34 }]),
        ),
    ] {
        let found = edges
            .iter()
            .find(|it| it["edge"]["status"] == status)
            .unwrap();
        assert_eq!(found["edge"]["target"], *target);
        assert_eq!(found["edge"]["sourceFileId"], "a");
        assert_eq!(found["edge"]["anchors"], json!([]));
        assert_eq!(found["spans"], spans);
    }
    assert_eq!(
        answer.of_type("diagnostic"),
        [json!({
            "type": "diagnostic",
            "requestId": "req_1",
            "severity": "info",
            "message": "careful",
            "file": { "fileId": "a", "side": "new" },
            "span": { "start": 35, "end": 47 },
            "producer": { "id": "toy", "version": "1.0.0" },
        })]
    );
    let coverage = answer.of_type("coverage");
    let capabilities = &coverage[0]["coverage"]["capabilities"];
    assert_eq!(capabilities["syntax"], json!({ "status": "available" }));
    assert_eq!(capabilities["semantics"], json!({ "status": "available" }));
    assert_eq!(
        capabilities["framework"],
        json!({ "status": "partial", "reason": "6 lines." })
    );
    // The file no adapter claims reads as it does with no adapter at all.
    assert_eq!(
        coverage[2],
        run(ENGINE, &request(&files)).of_type("coverage")[2]
    );
    let analyzers = &answer.of_type("complete")[0]["analyzers"];
    let ids: Vec<&Value> = analyzers
        .as_array()
        .unwrap()
        .iter()
        .map(|it| &it["id"])
        .collect();
    assert_eq!(ids, ["mergemap-engine", "counter", "toy"]);
}

#[test]
fn gives_the_same_bytes() {
    let ids: Vec<String> = (0..10).map(|n| format!("f{n}")).collect();
    let paths: Vec<String> = ids.iter().map(|id| format!("{id}.toy")).collect();
    let text: String = (0..10)
        .map(|n| format!("def d{n}\nuse f{n}\nmaybe f{n}\n"))
        .collect();
    let files: Vec<_> = ids
        .iter()
        .zip(&paths)
        .map(|(id, path)| (&**id, "new", &**path, &*text))
        .collect();
    let first = run(with_adapter(), &request(&files));
    first.assert_answered();
    assert_eq!(first.of_type("facts").len(), 20);
    let second = run(with_adapter(), &request(&files));
    assert_eq!(first.stdout, second.stdout);
}

#[test]
fn runs_nothing_it_is_sent() {
    let folder = Path::new(env!("CARGO_TARGET_TMPDIR")).join("runs-nothing");
    let _ = fs::remove_dir_all(&folder);
    fs::create_dir_all(&folder).unwrap();
    let scripts = [
        "preinstall",
        "install",
        "postinstall",
        "prepare",
        "build",
        "test",
    ]
    .map(|name| (name.to_owned(), json!(format!("touch marker-{name}"))));
    let manifest =
        json!({ "name": "fixture", "scripts": Value::Object(scripts.into_iter().collect()) });
    let manifest = manifest.to_string();
    fs::write(folder.join("package.json"), &manifest).unwrap();

    let mut child = Command::new(with_adapter())
        .current_dir(&folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let input = request(&[("manifest", "new", "package.json", &manifest)]);
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    finish(child).assert_answered();
    let left: Vec<_> = fs::read_dir(&folder)
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(left, ["package.json"]);
}
