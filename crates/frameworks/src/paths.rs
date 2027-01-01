//! How the paths of a call, an operation and a route compare, one segment at a time.

/// The path of a URL, or what is known of it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Path {
    segments: Vec<Segment>,
    ends_in_slash: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum Segment {
    Written(String),
    /// A parameter, or one value of a call.
    One,
    /// Any number of segments, none of them known.
    Rest,
}

/// How well two paths fit. A later one is better.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum Fit {
    /// Only when a value of the call is what the other path writes, as `${name}` can be `latest`.
    ByValue,
    /// What is known of both fits, and some of it isn't known.
    InPart,
    Whole,
}

/// Stands for a value in a written path. No text that Git reads as one holds it.
pub const GAP: char = '\0';

/// More than any real path has. It bounds the time that two of them take.
const MOST_SEGMENTS: usize = 64;

impl Path {
    /// A path of which nothing is known.
    pub fn unknown() -> Self {
        Self::new(vec![Segment::Rest], false)
    }

    /// The path of a call, with a [`GAP`] for each value. It ends at its query, and none is `/`.
    pub fn of_call(path: &str) -> Self {
        let path = path.split(['?', '#']).next().unwrap_or_default();
        let path = if path.is_empty() { "/" } else { path };
        Self::read(path, |segment| {
            let values = segment.matches(GAP).count();
            match (values, segment.chars().count()) {
                (0, _) => Segment::Written(segment.to_owned()),
                (1, 1) => Segment::One,
                _ => Segment::Rest,
            }
        })
    }

    /// The path of an operation or a route, as OpenAPI, FastAPI or Flask writes it.
    pub fn of_template(path: &str) -> Self {
        Self::read(path, |segment| {
            let braced = segment
                .strip_prefix('{')
                .and_then(|rest| rest.strip_suffix('}'));
            let angled = segment
                .strip_prefix('<')
                .and_then(|rest| rest.strip_suffix('>'));
            let is_open = |name: &str| name.contains(['{', '}', '<', '>', GAP]);
            match (braced, angled) {
                (Some(name), _) if !is_open(name) && !name.ends_with(":path") => Segment::One,
                (_, Some(name)) if !is_open(name) && !name.starts_with("path:") => Segment::One,
                _ if is_open(segment) => Segment::Rest,
                _ => Segment::Written(segment.to_owned()),
            }
        })
    }

    /// The path of a server's URL, where a variable can hold several segments.
    pub fn of_server(path: &str) -> Self {
        Self::read(path, |segment| {
            if segment.contains(['{', '}']) {
                Segment::Rest
            } else {
                Segment::Written(segment.to_owned())
            }
        })
    }

    fn read(path: &str, segment: impl Fn(&str) -> Segment) -> Self {
        // So `/` after a prefix, like `/jobs`, is `/jobs/`.
        let ends_in_slash = path.ends_with('/');
        let inside = path.strip_prefix('/').unwrap_or(path);
        let inside = inside.strip_suffix('/').unwrap_or(inside);
        if inside.is_empty() {
            return Self::new(Vec::new(), ends_in_slash);
        }
        Self::new(inside.split('/').map(segment).collect(), ends_in_slash)
    }

    fn new(segments: Vec<Segment>, ends_in_slash: bool) -> Self {
        if segments.len() > MOST_SEGMENTS {
            return Self::unknown();
        }
        Self {
            segments,
            ends_in_slash,
        }
    }

    /// How many steps it takes to compare it with a path of no segments.
    pub fn length(&self) -> usize {
        self.segments.len() + 1
    }

    /// This path, and then another.
    pub fn then(&self, next: &Self) -> Self {
        Self::new(
            [&self.segments[..], &next.segments].concat(),
            next.ends_in_slash,
        )
    }

    /// Whether every segment is there, a parameter being one.
    pub fn is_whole(&self) -> bool {
        !self.segments.contains(&Segment::Rest)
    }

    /// Whether the path says enough to look for what it leads to: all but its start is there, and
    /// without the start, at least one segment is written.
    pub fn is_written(&self) -> bool {
        match &self.segments[..] {
            [Segment::Rest, end @ ..] => {
                !end.contains(&Segment::Rest)
                    && end.iter().any(|it| matches!(it, Segment::Written(_)))
            }
            whole => !whole.contains(&Segment::Rest),
        }
    }

    /// Which of two paths that fit a call comes first, as OpenAPI has it: a written segment before
    /// a parameter. The lowest is the first.
    pub fn parameters(&self) -> Vec<bool> {
        let segments = self.segments.iter();
        segments
            .map(|it| !matches!(it, Segment::Written(_)))
            .collect()
    }

    /// How a call's path, or an operation's, fits what should answer it, or nothing when it doesn't.
    /// A path with another end, like `/jobs/` and `/jobs`, fits in part.
    pub fn fit(&self, other: &Self) -> Option<Fit> {
        let [apart, shared] = self.fits(other, false);
        apart.max(shared)
    }

    /// The same, for two paths that write at least one equal segment.
    pub fn shared_fit(&self, other: &Self) -> Option<Fit> {
        self.fits(other, false)[1]
    }

    /// Whether nothing that both write shows that a call with this path doesn't lead there. A value
    /// can hold several segments here, as in `/api/${path}`.
    pub fn may_reach(&self, other: &Self) -> bool {
        self.fits(other, true).iter().any(Option::is_some)
    }

    /// The best fit with no equal written segment, and the best with one.
    fn fits(&self, other: &Self, values_are_long: bool) -> [Option<Fit>; 2] {
        let (ours, theirs) = (&self.segments, &other.segments);
        let has_rest = !(self.is_whole() && other.is_whole());
        let is_fixed = !has_rest && !(values_are_long && ours.contains(&Segment::One));
        if is_fixed && ours.len() != theirs.len() {
            return [None, None];
        }
        let whole = if self.ends_in_slash == other.ends_in_slash {
            Fit::Whole
        } else {
            Fit::InPart
        };
        let width = theirs.len() + 1;
        // How the ends of the two fit, from each pair of places on.
        let mut ends = vec![[None, None]; (ours.len() + 1) * width];
        for at in (0..=ours.len()).rev() {
            for there in (0..width).rev() {
                let end = |at: usize, there: usize| ends[at * width + there];
                let (our, their) = (ours.get(at), theirs.get(there));
                let mut best = [None, None];
                let mut take = |found: [Option<Fit>; 2], limit: Fit, is_shared: bool| {
                    let found = found.map(|fit| fit.map(|fit| fit.min(limit)));
                    if is_shared {
                        best[1] = best[1].max(found[0]).max(found[1]);
                    } else {
                        best = [best[0].max(found[0]), best[1].max(found[1])];
                    }
                };
                if our.is_none() && their.is_none() {
                    take([Some(whole), None], whole, false);
                }
                if our == Some(&Segment::Rest) {
                    take(end(at + 1, there), Fit::InPart, false);
                    if their.is_some() {
                        take(end(at, there + 1), Fit::InPart, false);
                    }
                }
                if their == Some(&Segment::Rest) {
                    take(end(at, there + 1), Fit::InPart, false);
                    if our.is_some() {
                        take(end(at + 1, there), Fit::InPart, false);
                    }
                }
                if let (Some(our), Some(their)) = (our, their) {
                    match (our, their) {
                        (Segment::Written(one), Segment::Written(other)) if one == other => {
                            take(end(at + 1, there + 1), Fit::Whole, true);
                        }
                        (Segment::Written(_) | Segment::One, Segment::One) => {
                            take(end(at + 1, there + 1), Fit::Whole, false);
                        }
                        (Segment::One, Segment::Written(_)) => {
                            take(end(at + 1, there + 1), Fit::ByValue, false);
                        }
                        _ => {}
                    }
                    if values_are_long && *our == Segment::One {
                        take(end(at, there + 1), Fit::InPart, false);
                    }
                }
                ends[at * width + there] = best;
            }
        }
        ends[0]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_path_in_three_forms_is_the_same() {
        let call = Path::of_call(&format!("/jobs/{GAP}/cancel"));
        let operation = Path::of_template("/jobs/{id}/cancel");
        for route in ["/jobs/{job_id}/cancel", "/jobs/<int:job_id>/cancel"] {
            let route = Path::of_template(route);
            assert_eq!(call.fit(&operation), Some(Fit::Whole));
            assert_eq!(operation.fit(&route), Some(Fit::Whole));
            assert_eq!(call.shared_fit(&route), Some(Fit::Whole));
        }
    }

    #[test]
    fn a_call_fits_what_can_answer_it() {
        use Fit::{ByValue, InPart, Whole};
        for (call, route, fit, shared) in [
            ("/jobs/7", "/jobs/{id}", Some(Whole), Some(Whole)),
            ("/jobs?a=/b", "/jobs", Some(Whole), Some(Whole)),
            ("/jobs#a", "/jobs", Some(Whole), Some(Whole)),
            ("/", "/", Some(Whole), None),
            ("/7", "/{id}", Some(Whole), None),
            ("/jobs/\0", "/jobs/latest", Some(ByValue), Some(ByValue)),
            ("/jobs/", "/jobs", Some(InPart), Some(InPart)),
            ("/jobs", "/job", None, None),
            ("/jobs", "/Jobs", None, None),
            ("/jobs", "/jobs/{id}", None, None),
            ("/jobs/7/a", "/jobs/{id}", None, None),
            // A parameter that takes any number of segments.
            (
                "/files/a/b",
                "/files/{path:path}",
                Some(InPart),
                Some(InPart),
            ),
            (
                "/files/a/b",
                "/files/<path:name>",
                Some(InPart),
                Some(InPart),
            ),
            ("/files/a.b", "/files/{name}.b", Some(InPart), Some(InPart)),
            ("/other/a/b", "/files/{path:path}", None, None),
        ] {
            let (call, route) = (Path::of_call(call), Path::of_template(route));
            assert_eq!(call.fit(&route), fit, "{call:?} {route:?}");
            assert_eq!(call.shared_fit(&route), shared, "{call:?} {route:?}");
        }
    }

    #[test]
    fn a_path_with_no_start_fits_by_its_end() {
        let ending = |end: &str| Path::unknown().then(&Path::of_call(end));
        let mounted = |end: &str| Path::unknown().then(&Path::of_template(end));
        let whole = Path::of_template("/v1/jobs/{id}");
        assert_eq!(ending("/jobs/7").fit(&whole), Some(Fit::InPart));
        assert_eq!(ending("/jobs").fit(&whole), Some(Fit::InPart));
        assert_eq!(ending("/jobs").shared_fit(&whole), None);
        assert_eq!(ending("/tasks/7").fit(&whole), None);
        let call = Path::of_call("/v1/jobs/7");
        assert_eq!(call.shared_fit(&mounted("/jobs/{id}")), Some(Fit::InPart));
        assert_eq!(call.fit(&mounted("/tasks/{id}")), None);
        assert_eq!(Path::of_call("/7").fit(&mounted("/jobs/{id}")), None);
        assert_eq!(
            ending("/jobs/7").shared_fit(&mounted("/a/jobs/{id}")),
            Some(Fit::InPart)
        );
    }

    #[test]
    fn a_call_may_reach_all_that_nothing_written_rules_out() {
        for (call, route, may) in [
            ("/jobs/\0", "/jobs/latest", true),
            // One value can hold several segments.
            ("/api/\0", "/api/jobs/{id}/cancel", true),
            ("/api/\0/b", "/api/jobs/{id}/cancel", false),
            ("/jobs/\0\0", "/jobs/{id}/cancel", true),
            ("/jobs\0", "/jobs", true),
            ("/other/\0", "/jobs/{id}", false),
            ("/ping", "/jobs/{id}/cancel", false),
        ] {
            let (call, route) = (Path::of_call(call), Path::of_template(route));
            assert_eq!(call.may_reach(&route), may, "{call:?} {route:?}");
        }
        assert!(Path::unknown().may_reach(&Path::of_template("/jobs")));
        assert!(Path::of_call("/jobs").may_reach(&Path::unknown()));
    }

    #[test]
    fn a_path_is_written_when_only_its_start_is_missing() {
        for (path, is_written, is_whole) in [
            (Path::of_call("/jobs/\0"), true, true),
            (Path::of_call("/"), true, true),
            (Path::unknown(), false, false),
            (Path::unknown().then(&Path::of_call("/jobs")), true, false),
            (Path::unknown().then(&Path::of_call("/\0")), false, false),
            (Path::of_call("/jobs\0"), false, false),
        ] {
            assert_eq!((path.is_written(), path.is_whole()), (is_written, is_whole));
        }
    }

    #[test]
    fn a_path_too_long_to_compare_is_an_unknown_one() {
        assert_eq!(Path::of_call(&"/a".repeat(5000)), Path::unknown());
        assert!(Path::of_call(&"/a".repeat(MOST_SEGMENTS)).is_whole());
    }
}
