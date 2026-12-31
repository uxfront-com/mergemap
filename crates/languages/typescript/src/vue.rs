//! Finding the script blocks of a Vue file, as Vue's own compiler does: only at the top level.

use std::ops::Range;

/// What a Vue file holds for this adapter.
#[derive(Default)]
pub struct Component<'t> {
    pub scripts: Vec<Script<'t>>,
    /// The start of a block, a comment or a tag that never ends. Nothing after it is read.
    pub unclosed: Option<Range<usize>>,
}

pub struct Script<'t> {
    /// Nothing for a block that doesn't say, or says nothing.
    pub lang: Option<&'t str>,
    /// The file the script is in, for a block that points at one.
    pub src: Option<&'t str>,
    pub tag: Range<usize>,
    pub content: Range<usize>,
}

const COMMENT: (&str, &str) = ("<!--", "-->");
const INTERPOLATION: (&str, &str) = ("{{", "}}");
const TEMPLATE: &str = "template";

/// The elements in a template whose content is text up to their end tag.
const TEXT_ELEMENTS: [&str; 4] = ["script", "style", "textarea", "title"];

pub fn component(text: &str) -> Component<'_> {
    let mut found = Component::default();
    let mut at = 0;
    while let Some(start) = find(text, at, "<") {
        let next = if text[start..].starts_with(COMMENT.0) {
            comment_end(text, start)
        } else if starts_name(text, start + 1) {
            block(text, start, &mut found.scripts)
        } else {
            Some(start + 1)
        };
        let Some(next) = next else {
            found.unclosed = Some(start..start + 1);
            break;
        };
        at = next;
    }
    found
}

/// Reads the block that starts here, and gives the end of it, or nothing when it has none.
fn block<'t>(text: &'t str, start: usize, scripts: &mut Vec<Script<'t>>) -> Option<usize> {
    let tag = Tag::read(text, start)?;
    let content = if tag.closes_itself {
        tag.end..tag.end
    } else if tag.name == TEMPLATE && matches!(tag.attribute("lang"), None | Some("html")) {
        tag.end..template_end(text, tag.end)?
    } else {
        // Any other block is plain text up to its first end tag.
        tag.end..end_tag(text, tag.end, tag.name)?
    };
    let end = content.end;
    if tag.name == "script" {
        scripts.push(Script {
            lang: tag.attribute("lang"),
            src: tag.attribute("src"),
            tag: start..tag.end,
            content,
        });
    }
    // The end tag starts with `</`, which starts no block.
    Some(end)
}

/// The start of the end tag of a template, which can hold others.
fn template_end(text: &str, mut at: usize) -> Option<usize> {
    let mut depth = 1;
    // The element with a `v-pre`, and how many of its name are open. It has no interpolation.
    let mut verbatim: Option<(&str, usize)> = None;
    loop {
        let start = at + text[at..].find(['<', '{'])?;
        at = if text[start..].starts_with(INTERPOLATION.0) && verbatim.is_none() {
            // Vue reads no tag in there, as in `{{ a<b }}`.
            find(text, start, INTERPOLATION.1)? + INTERPOLATION.1.len()
        } else if text[start..].starts_with(COMMENT.0) {
            comment_end(text, start)?
        } else if is_end_tag(text, start, TEMPLATE) {
            depth -= 1;
            if depth == 0 {
                return Some(start);
            }
            start + 2
        } else if text[start..].starts_with('<') && starts_name(text, start + 1) {
            // Read whole, since the value of an attribute can hold a tag.
            let tag = Tag::read(text, start)?;
            if !tag.closes_itself {
                depth += usize::from(tag.name == TEMPLATE);
                match &mut verbatim {
                    Some((name, open)) => *open += usize::from(*name == tag.name),
                    None if tag.has("v-pre") => verbatim = Some((tag.name, 1)),
                    None => {}
                }
            }
            if TEXT_ELEMENTS.contains(&tag.name) && !tag.closes_itself {
                end_tag(text, tag.end, tag.name)?
            } else {
                tag.end
            }
        } else {
            start + 1
        };
        if let Some((name, open)) = &mut verbatim
            && is_end_tag(text, start, name)
        {
            *open -= 1;
            if *open == 0 {
                verbatim = None;
            }
        }
    }
}

fn comment_end(text: &str, start: usize) -> Option<usize> {
    find(text, start + COMMENT.0.len(), COMMENT.1).map(|end| end + COMMENT.1.len())
}

/// The start of the first end tag of this name.
fn end_tag(text: &str, mut at: usize, name: &str) -> Option<usize> {
    loop {
        let start = find(text, at, "</")?;
        if is_end_tag(text, start, name) {
            return Some(start);
        }
        at = start + 2;
    }
}

fn is_end_tag(text: &str, start: usize, name: &str) -> bool {
    let after = start + 2 + name.len();
    text[start..].starts_with("</")
        && text
            .get(start + 2..after)
            .is_some_and(|found| found.eq_ignore_ascii_case(name))
        && text[after..].starts_with(ends_name)
}

fn starts_name(text: &str, at: usize) -> bool {
    text[at..].starts_with(|next: char| next.is_ascii_alphabetic())
}

fn ends_name(next: char) -> bool {
    next.is_ascii_whitespace() || matches!(next, '/' | '>')
}

fn find(text: &str, from: usize, wanted: &str) -> Option<usize> {
    text[from..].find(wanted).map(|at| from + at)
}

/// A start tag.
struct Tag<'t> {
    name: &'t str,
    attributes: Vec<(&'t str, &'t str)>,
    closes_itself: bool,
    end: usize,
}

impl<'t> Tag<'t> {
    fn read(text: &'t str, start: usize) -> Option<Self> {
        let mut rest = &text[start + 1..];
        let name = take_until(&mut rest, ends_name)?;
        let mut attributes = Vec::new();
        loop {
            rest = rest.trim_ascii_start();
            let closes_itself = rest.starts_with("/>");
            if closes_itself || rest.starts_with('>') {
                let end = text.len() - rest.len() + if closes_itself { 2 } else { 1 };
                return Some(Self {
                    name,
                    attributes,
                    closes_itself,
                    end,
                });
            }
            if let Some(after) = rest.strip_prefix('/') {
                rest = after;
                continue;
            }
            // A name can start with `=`, so each turn takes at least one character.
            let length = rest.chars().next()?.len_utf8();
            let end = rest[length..].find(|next| ends_name(next) || next == '=')? + length;
            let (key, after) = rest.split_at(end);
            rest = after.trim_ascii_start();
            let value = match rest.strip_prefix('=') {
                Some(after) => {
                    rest = after.trim_ascii_start();
                    value(&mut rest)?
                }
                None => "",
            };
            attributes.push((key, value));
        }
    }

    fn has(&self, name: &str) -> bool {
        self.attributes.iter().any(|(key, _)| *key == name)
    }

    /// The value of an attribute, or nothing when it's empty or missing.
    fn attribute(&self, name: &str) -> Option<&'t str> {
        let mut attributes = self.attributes.iter();
        let (_, value) = attributes.find(|(key, _)| *key == name)?;
        Some(*value).filter(|value| !value.is_empty())
    }
}

fn value<'t>(rest: &mut &'t str) -> Option<&'t str> {
    for quote in ['"', '\''] {
        if let Some(quoted) = rest.strip_prefix(quote) {
            let (value, after) = quoted.split_once(quote)?;
            *rest = after;
            return Some(value);
        }
    }
    take_until(rest, |next| next.is_ascii_whitespace() || next == '>')
}

fn take_until<'t>(rest: &mut &'t str, ends: impl Fn(char) -> bool) -> Option<&'t str> {
    let (taken, after) = rest.split_at(rest.find(ends)?);
    *rest = after;
    Some(taken)
}
