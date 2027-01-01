//! Which HTTP call of a file leads to which route of another, over the operation of an OpenAPI
//! document that names both. It reads only the facts and the texts it's handed: it opens no file,
//! asks no server and follows no `$ref`.
//!
//! [`detect`] takes both sides of a comparison, since a link that one side lacks is either gone or
//! only left out there, and it takes the two to tell which.

mod clients;
mod libraries;
mod openapi;
mod paths;
mod routes;

use std::{
    collections::{BTreeSet, HashMap, HashSet},
    fmt,
};

use mergemap_language_core::{ByteSpan, Capability, FileFacts, Id, Text};

use clients::{Client, Host, HttpCall};
use openapi::{Operation, Specification, is_named_specification};
pub use openapi::{Reading, can_be_specification};
use paths::{Fit, Path};
use routes::{Handler, Mounts, can_hold_routes};

/// The most guesses that one call gives. With more, none of them says anything.
const MOST_GUESSES: usize = 5;

/// The most steps that comparing each call with what may answer it can take. It bounds the time of a
/// change whose author wants it to take long.
const MOST_STEPS: usize = 500_000_000;

/// One file of a side.
pub struct File<'a> {
    pub id: &'a Id,
    pub path: &'a str,
    /// What an adapter that hands over calls found in it.
    pub facts: Option<&'a FileFacts>,
    /// Whether that adapter read all of it.
    pub is_whole: bool,
    /// What its text is as a specification, or nothing when the request holds no text of it.
    pub reading: Option<&'a Reading>,
}

/// What [`detect`] found of one file.
#[derive(Debug, Default, PartialEq)]
pub struct Found {
    /// Nothing when neither side links a call of the file.
    pub links: Option<Links>,
    /// Nothing for a file that says nothing of HTTP, since no one looked for it there.
    pub framework: Option<Capability>,
}

#[derive(Debug, PartialEq)]
pub struct Links {
    pub links: Vec<Link>,
    /// Whether each link that only the other side has is known to be gone here.
    pub is_complete: bool,
}

/// One call, and what answers it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Link {
    /// The call's position in the references of its file.
    pub reference: usize,
    pub target: Target,
    /// The places in other files that the link goes through: the operation if there is one, and then
    /// the route.
    pub via: Vec<(Id, ByteSpan)>,
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub enum Target {
    /// This file answers the call, as an operation names both.
    File(Id),
    /// This file may answer it.
    Candidate(Id),
    /// Nothing that was read answers this operation, like `POST /jobs/{id}/cancel`.
    Unanswered(Text),
}

/// More calls and routes than can be compared.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct TooMany;

impl fmt::Display for TooMany {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("It has more HTTP calls and routes than can be compared.")
    }
}

impl std::error::Error for TooMany {}

/// Links the calls of both sides, the old one first. Each answer has the files in their order.
pub fn detect(old: &[File<'_>], new: &[File<'_>]) -> Result<[Vec<Found>; 2], TooMany> {
    let sides = [Side::of(old, new), Side::of(new, old)];
    let steps = sides.iter().map(Side::steps);
    if steps.fold(0, usize::saturating_add) > MOST_STEPS {
        return Err(TooMany);
    }
    let mut outcomes = sides.each_ref().map(Side::outcomes);
    // What one side proves can show that the other only can't.
    let proven = [0, 1].map(|at| sides[at].proven(&outcomes[at].of_files));
    for at in [0, 1] {
        sides[at].leave_out_unproven(&mut outcomes[at], &proven[1 - at]);
    }
    let links = [0, 1].map(|at| sides[at].links(&outcomes[at].of_files));
    Ok([0, 1].map(|at| {
        let (here, there) = (&sides[at], &sides[1 - at]);
        let (ours, theirs) = (&links[at], &links[1 - at]);
        let reasons = here.reasons(&outcomes[at]);
        reasons
            .into_iter()
            .enumerate()
            .map(|(file, framework)| {
                let other = there.position_of.get(here.files[file].id).copied();
                let others = other.map_or(&[][..], |other| &theirs[other]);
                let has_links = !ours[file].is_empty() || !others.is_empty();
                Found {
                    links: has_links.then(|| Links {
                        links: ours[file].clone(),
                        is_complete: here.is_complete(file, &ours[file], there, others),
                    }),
                    framework,
                }
            })
            .collect()
    }))
}

/// One side, with what its files say of HTTP.
struct Side<'a> {
    files: &'a [File<'a>],
    position_of: HashMap<&'a Id, usize>,
    /// By the file's position, like the next one.
    clients: Vec<Client>,
    handlers: Vec<Handler>,
    /// Every route, by the position of its file and by its own there.
    routes: Vec<PlacedRoute>,
    specifications: Vec<Named<'a>>,
    hosts: HashSet<&'a str>,
    /// The files that are a specification which wasn't read whole here.
    unread: HashSet<&'a Id>,
    /// Whether one of them has nothing on the other side to say what it holds.
    has_unknown: bool,
}

struct PlacedRoute {
    file: usize,
    position: usize,
    path: Path,
}

/// A specification that names operations.
struct Named<'a> {
    id: &'a Id,
    specification: &'a Specification,
    /// Whether it's the other side's text, for one that can't be read here. It proves nothing then, and
    /// can only raise a doubt.
    is_borrowed: bool,
}

/// An operation that a call fits, with the path that did.
struct Fitting<'s> {
    from: &'s Named<'s>,
    operation: &'s Operation,
    path: &'s Path,
}

/// What became of one call.
enum Outcome {
    /// Its path or its method is only known at run time.
    AtRunTime,
    /// It leads to a server that no specification names.
    Outside,
    Linked(Vec<Answer>),
    /// The operation it matches has no route, with its place and its name.
    Unanswered {
        name: Text,
        via: (Id, ByteSpan),
    },
    NoRoute,
    TooManyRoutes,
    /// Only a specification that can't be read here says where it leads.
    LeftOut,
}

struct Outcomes {
    /// One for each call, by its file.
    of_files: Vec<Vec<Outcome>>,
    /// The routes that a call fits with no link to say so, by their positions among the side's.
    maybe_called: HashSet<usize>,
}

/// A route that answers a call.
struct Answer {
    /// Its position among the side's routes.
    route: usize,
    is_proven: bool,
    /// The operation's specification and place, when there is one.
    via: Option<(Id, ByteSpan)>,
}

/// The pairs of a client and a handler that a side proves, each with the specifications it takes.
type Proven = HashMap<(Id, Id), BTreeSet<Id>>;

impl<'a> Side<'a> {
    fn of(files: &'a [File<'a>], others: &'a [File<'a>]) -> Self {
        let there: HashMap<&Id, &File<'_>> = others.iter().map(|file| (file.id, file)).collect();
        let mut clients = Vec::with_capacity(files.len());
        let mut handlers = Vec::with_capacity(files.len());
        let mut specifications = Vec::new();
        let mut unread = HashSet::new();
        let mut has_unknown = false;
        for file in files {
            let client = file.facts.map(|facts| Client::of(file.path, facts));
            clients.push(client.unwrap_or_default());
            let handler = file.facts.map(|facts| Handler::of(file.path, facts));
            handlers.push(handler.unwrap_or_default());

            let other = there.get(file.id).and_then(|it| it.reading);
            if let Some(Reading::Read(specification)) = file.reading {
                specifications.push(Named {
                    id: file.id,
                    specification,
                    is_borrowed: false,
                });
            }
            let is_unread = match file.reading {
                Some(Reading::Read(specification)) => !specification.is_whole,
                Some(Reading::NotValid | Reading::OtherVersion) => true,
                Some(Reading::Other) => false,
                Some(Reading::Broken) | None => {
                    other.is_some_and(Reading::is_specification)
                        || is_named_specification(file.path)
                }
            };
            if is_unread {
                unread.insert(file.id);
                match other {
                    Some(Reading::Read(specification)) if specification.is_whole => {
                        specifications.push(Named {
                            id: file.id,
                            specification,
                            is_borrowed: true,
                        });
                    }
                    _ => has_unknown = true,
                }
            }
        }
        let has_unread_file = files
            .iter()
            .any(|file| can_hold_routes(file.path) && !file.is_read());
        let mounts = Mounts::of(handlers.iter(), has_unread_file);
        let routes = handlers.iter().enumerate().flat_map(|(file, handler)| {
            let routes = handler.routes.iter().enumerate();
            routes.map(move |(position, route)| PlacedRoute {
                file,
                position,
                path: mounts.path_of(route),
            })
        });
        Self {
            files,
            position_of: (0..files.len()).map(|at| (files[at].id, at)).collect(),
            routes: routes.collect(),
            hosts: specifications
                .iter()
                .map(|it| it.specification)
                .flat_map(|it| &it.hosts)
                .map(String::as_str)
                .collect(),
            clients,
            handlers,
            specifications,
            unread,
            has_unknown,
        }
    }

    /// How many steps comparing every call with every route and operation takes.
    fn steps(&self) -> usize {
        let calls = self.clients.iter().flat_map(|it| &it.calls);
        let calls: usize = calls.map(|it| it.path.length()).sum();
        let routes: usize = self.routes.iter().map(|it| it.path.length()).sum();
        let named = self.specifications.iter().map(|it| it.specification);
        let addresses = named
            .flat_map(|it| &it.operations)
            .flat_map(|it| &it.addresses);
        let operations: usize = addresses.map(|(_, path)| path.length()).sum();
        calls.saturating_mul(routes + operations)
    }

    fn route(&self, at: usize) -> &routes::Route {
        let PlacedRoute { file, position, .. } = self.routes[at];
        &self.handlers[file].routes[position]
    }

    /// Where a route is written: the name of its decorator.
    fn place_of(&self, route: usize) -> (Id, ByteSpan) {
        let file = &self.files[self.routes[route].file];
        let facts = file.facts.expect("a file with a route has facts");
        let reference = &facts.references[self.route(route).reference];
        (file.id.clone(), reference.span)
    }

    fn outcomes(&self) -> Outcomes {
        let mut maybe_called = HashSet::new();
        let clients = self.clients.iter();
        let of_files = clients.map(|client| {
            let calls = client.calls.iter();
            calls
                .map(|it| self.outcome_of(it, &mut maybe_called))
                .collect()
        });
        Outcomes {
            of_files: of_files.collect(),
            maybe_called,
        }
    }

    fn outcome_of(&self, call: &HttpCall, maybe_called: &mut HashSet<usize>) -> Outcome {
        if let Host::Named(host) = &call.host
            && !self.hosts.contains(host.as_str())
        {
            return Outcome::Outside;
        }
        let Some(method) = call.method.as_deref().filter(|_| call.path.is_written()) else {
            return Outcome::AtRunTime;
        };
        let (fitting, has_doubt) = self.operations_for(call, method);
        let operation = match &fitting[..] {
            [only] => Some(only),
            _ => None,
        };
        if let Some(operation) = operation
            && !has_doubt
            && call.is_certain
            && !operation.from.is_borrowed
            && !self.has_unknown
            && let Some(route) = self.only_route_for(call, method, operation)
        {
            return Outcome::Linked(vec![Answer {
                route,
                is_proven: true,
                via: Some(operation.place()),
            }]);
        }
        let guesses = self.guesses_for(call, method, operation);
        if guesses.len() > MOST_GUESSES {
            maybe_called.extend(guesses);
            return Outcome::TooManyRoutes;
        }
        if !guesses.is_empty() {
            let answers = guesses.into_iter().map(|route| {
                let via = operation.filter(|it| {
                    let fit = it.path.fit(&self.routes[route].path);
                    !it.from.is_borrowed && fit >= Some(Fit::InPart)
                });
                Answer {
                    route,
                    is_proven: false,
                    via: via.map(Fitting::place),
                }
            });
            return Outcome::Linked(answers.collect());
        }
        let Some(operation) = operation else {
            return Outcome::NoRoute;
        };
        if operation.from.is_borrowed {
            return Outcome::LeftOut;
        }
        Outcome::Unanswered {
            name: operation.operation.name(),
            via: operation.place(),
        }
    }

    /// The operations that a call is a call of, in every specification, and whether another one may be
    /// meant.
    fn operations_for(&self, call: &HttpCall, method: &str) -> (Vec<Fitting<'_>>, bool) {
        let mut fitting = Vec::new();
        let mut has_doubt = false;
        for named in &self.specifications {
            let mut whole = Vec::new();
            let operations = named.specification.operations.iter();
            for operation in operations.filter(|it| it.method == method) {
                let on_host = operation.addresses.iter().filter(|(host, _)| {
                    !matches!(&call.host, Host::Named(name) if host.as_ref() != Some(name))
                });
                let fits = on_host.filter_map(|(_, path)| Some((call.path.fit(path)?, path)));
                match fits.max_by_key(|(fit, _)| *fit) {
                    Some((Fit::Whole, path)) => whole.push(Fitting {
                        from: named,
                        operation,
                        path,
                    }),
                    Some((Fit::InPart, _)) => has_doubt = true,
                    _ => {}
                }
            }
            let first = whole.iter().map(|it| it.path.parameters()).min();
            fitting.extend(
                whole
                    .into_iter()
                    .filter(|it| Some(it.path.parameters()) == first),
            );
        }
        (fitting, has_doubt)
    }

    /// The route that answers an operation, when it's the only one that may and its whole path is
    /// known.
    fn only_route_for(
        &self,
        call: &HttpCall,
        method: &str,
        operation: &Fitting<'_>,
    ) -> Option<usize> {
        let mut possible = (0..self.routes.len()).filter(|at| {
            let (route, path) = (self.route(*at), &self.routes[*at].path);
            route.is_certain
                && route.may_answer(method)
                && (operation.path.fit(path) >= Some(Fit::InPart)
                    || call.path.fit(path) >= Some(Fit::InPart))
        });
        let (first, second) = (possible.next()?, possible.next());
        let path = &self.routes[first].path;
        let is_proven = second.is_none()
            && self.route(first).is_written
            && operation.path.fit(path) == Some(Fit::Whole);
        is_proven.then_some(first)
    }

    /// The routes that a call may lead to, as far as their paths say.
    fn guesses_for(
        &self,
        call: &HttpCall,
        method: &str,
        operation: Option<&Fitting<'_>>,
    ) -> Vec<usize> {
        let mut guesses = Vec::new();
        let mut by_value = Vec::new();
        for at in 0..self.routes.len() {
            let (route, path) = (self.route(at), &self.routes[at].path);
            if !(route.is_certain && route.is_written && route.may_answer(method)) {
                continue;
            }
            // An operation that both fit takes the place of a segment that both write.
            let is_named = operation.is_some_and(|it| it.path.fit(path) >= Some(Fit::InPart));
            let fit = if is_named {
                call.path.fit(path)
            } else {
                call.path.shared_fit(path)
            };
            match fit {
                Some(Fit::ByValue) => by_value.push(at),
                Some(_) => guesses.push(at),
                None => {}
            }
        }
        if guesses.is_empty() {
            by_value
        } else {
            guesses
        }
    }

    /// The links that this side proves.
    fn proven(&self, outcomes: &[Vec<Outcome>]) -> Proven {
        let mut proven = Proven::new();
        for (file, outcomes) in outcomes.iter().enumerate() {
            let answers = outcomes.iter().filter_map(|it| match it {
                Outcome::Linked(answers) => Some(answers),
                _ => None,
            });
            for answer in answers.flatten().filter(|it| it.is_proven) {
                let handler = self.files[self.routes[answer.route].file].id;
                let through = answer.via.iter().map(|(id, _)| id.clone());
                proven
                    .entry((self.files[file].id.clone(), handler.clone()))
                    .or_default()
                    .extend(through);
            }
        }
        proven
    }

    /// Takes out each guess that the other side proves through a specification that can't be read
    /// here. Without it nothing says what became of the link, and a guess would say that it changed.
    fn leave_out_unproven(&self, outcomes: &mut Outcomes, elsewhere: &Proven) {
        if self.unread.is_empty() {
            return;
        }
        for (file, calls) in outcomes.of_files.iter_mut().enumerate() {
            for outcome in calls {
                let Outcome::Linked(answers) = outcome else {
                    continue;
                };
                let is_unproven = |answer: &Answer| {
                    let handler = self.files[self.routes[answer.route].file].id;
                    let through = elsewhere.get(&(self.files[file].id.clone(), handler.clone()));
                    !answer.is_proven
                        && through.is_some_and(|it| it.iter().any(|id| self.unread.contains(id)))
                };
                let (left_out, kept): (Vec<_>, Vec<_>) =
                    answers.drain(..).partition(|it| is_unproven(it));
                let left_out = left_out.iter().map(|it| it.route);
                outcomes.maybe_called.extend(left_out);
                *outcome = if kept.is_empty() {
                    Outcome::LeftOut
                } else {
                    Outcome::Linked(kept)
                };
            }
        }
    }

    /// The links of each file, in the order of its calls.
    fn links(&self, outcomes: &[Vec<Outcome>]) -> Vec<Vec<Link>> {
        let of_file = |(client, outcomes): (&Client, &Vec<Outcome>)| {
            let mut links = Vec::new();
            for (call, outcome) in client.calls.iter().zip(outcomes) {
                match outcome {
                    Outcome::Linked(answers) => links.extend(answers.iter().map(|answer| {
                        let place = self.place_of(answer.route);
                        let handler = place.0.clone();
                        Link {
                            reference: call.reference,
                            target: if answer.is_proven {
                                Target::File(handler)
                            } else {
                                Target::Candidate(handler)
                            },
                            via: answer.via.iter().cloned().chain([place]).collect(),
                        }
                    })),
                    Outcome::Unanswered { name, via } => links.push(Link {
                        reference: call.reference,
                        target: Target::Unanswered(name.clone()),
                        via: vec![via.clone()],
                    }),
                    _ => {}
                }
            }
            links
        };
        self.clients.iter().zip(outcomes).map(of_file).collect()
    }

    /// Whether each link that only the other side has from a file is known to be gone here.
    fn is_complete(&self, file: usize, ours: &[Link], there: &Self, theirs: &[Link]) -> bool {
        let held: HashSet<&str> = ours.iter().map(|it| it.target.name()).collect();
        let mut seen = HashSet::new();
        theirs
            .iter()
            .filter(|it| !held.contains(it.target.name()) && seen.insert(&it.target))
            .all(|link| match &link.target {
                Target::File(id) | Target::Candidate(id) => self.has_lost_handler(file, id),
                Target::Unanswered(name) => {
                    let named = self.specifications.iter().map(|it| it.specification);
                    let mut operations = named.flat_map(|it| &it.operations);
                    if self.unread.is_empty() && !operations.any(|it| it.has_name(name)) {
                        return true;
                    }
                    let operations = there.specifications.iter().filter(|it| !it.is_borrowed);
                    operations
                        .flat_map(|it| &it.specification.operations)
                        .filter(|it| it.has_name(name))
                        .all(|operation| self.has_lost_operation(file, ours, there, operation))
                }
            })
    }

    /// Whether no call of a file can lead to a handler any more.
    fn has_lost_handler(&self, file: usize, handler: &Id) -> bool {
        let Some(&handler) = self.position_of.get(handler) else {
            return true;
        };
        if !(self.files[file].is_read() && self.files[handler].is_read()) {
            return false;
        }
        let (client, handlers) = (&self.clients[file], &self.handlers[handler]);
        let has_calls = client.has_others() || !client.calls.is_empty();
        let mut routes = self.routes.iter().filter(|it| it.file == handler);
        if client.has_others() && routes.clone().next().is_some() {
            return false;
        }
        if handlers.has_others() && has_calls {
            return false;
        }
        !routes.any(|placed| {
            let route = &handlers.routes[placed.position];
            client.calls.iter().any(|call| {
                let fits_method = call.method.as_ref().is_none_or(|it| route.may_answer(it));
                fits_method && call.path.may_reach(&placed.path)
            })
        })
    }

    /// Whether a file's link to an operation with no handler is known to be gone, where the operation
    /// may still be there.
    fn has_lost_operation(
        &self,
        file: usize,
        ours: &[Link],
        there: &Self,
        operation: &Operation,
    ) -> bool {
        let client = &self.clients[file];
        if !self.files[file].is_read() || client.has_others() {
            return false;
        }
        // The handler that answers a call here may still do so on the other side, and only look as if
        // it's gone.
        let client_there = there.position_of.get(self.files[file].id);
        let is_lost_there = |target: &Target| match target {
            Target::File(id) | Target::Candidate(id) => {
                client_there.is_some_and(|client| there.has_lost_handler(*client, id))
            }
            Target::Unanswered(_) => true,
        };
        let linked: HashSet<usize> = ours
            .iter()
            .filter(|it| is_lost_there(&it.target))
            .map(|it| it.reference)
            .collect();
        client.calls.iter().all(|call| {
            let fits_method = call
                .method
                .as_ref()
                .is_none_or(|it| *it == operation.method);
            let may_reach = fits_method
                && operation
                    .addresses
                    .iter()
                    .any(|(_, path)| call.path.may_reach(path));
            !may_reach || linked.contains(&call.reference)
        })
    }

    /// What to say of each file, where there is something to say.
    fn reasons(&self, outcomes: &Outcomes) -> Vec<Option<Capability>> {
        let mut called = HashSet::new();
        for outcome in outcomes.of_files.iter().flatten() {
            if let Outcome::Linked(answers) = outcome {
                called.extend(answers.iter().map(|it| it.route));
            }
        }
        let mut counts: Vec<Counts> = outcomes
            .of_files
            .iter()
            .map(|outcomes| self.count_calls(outcomes))
            .collect();
        for (at, placed) in self.routes.iter().enumerate() {
            let route = self.route(at);
            let counts = &mut counts[placed.file];
            if !route.is_certain || called.contains(&at) {
                continue;
            }
            if !route.is_written {
                counts.routes_at_run_time += 1;
            } else if outcomes.maybe_called.contains(&at) {
                counts.maybe_called += 1;
            } else {
                counts.not_called += 1;
            }
        }
        let files = self.files.iter().zip(counts).enumerate();
        files
            .map(|(at, (file, mut counts))| {
                if file.facts.is_some() {
                    let (client, handler) = (&self.clients[at], &self.handlers[at]);
                    counts.uses_library = client.uses_library || handler.uses_library;
                    counts.may_hide = client.may_hide || handler.may_hide;
                    return Some(partial(counts.sentences()));
                }
                match file.reading? {
                    // Its name or the other side says what it is.
                    Reading::Broken if self.unread.contains(file.id) => {
                        reason_of(&Reading::NotValid)
                    }
                    reading => reason_of(reading),
                }
            })
            .collect()
    }

    fn count_calls(&self, outcomes: &[Outcome]) -> Counts {
        let mut counts = Counts::default();
        for outcome in outcomes {
            let is_proven = match outcome {
                Outcome::Outside => true,
                Outcome::AtRunTime => {
                    counts.at_run_time += 1;
                    false
                }
                Outcome::Linked(answers) => answers.iter().any(|it| it.is_proven),
                Outcome::Unanswered { .. } => {
                    counts.unanswered += 1;
                    false
                }
                Outcome::NoRoute => {
                    counts.no_route += 1;
                    false
                }
                Outcome::TooManyRoutes => {
                    counts.too_many += 1;
                    false
                }
                Outcome::LeftOut => {
                    counts.lacks_specification = true;
                    false
                }
            };
            counts.lacks_specification |= self.has_unknown && !is_proven;
        }
        counts
    }
}

impl File<'_> {
    /// Whether everything in it that is said of HTTP was read.
    fn is_read(&self) -> bool {
        self.facts.is_some() && self.is_whole
    }
}

impl Target {
    /// What the link leads to, whatever its status.
    fn name(&self) -> &str {
        match self {
            Self::File(id) | Self::Candidate(id) => id.as_str(),
            Self::Unanswered(name) => name.as_str(),
        }
    }
}

impl Operation {
    fn name(&self) -> Text {
        let name = format!("{} {}", self.method, self.template);
        Text::try_from(name).expect("a method isn't empty")
    }

    fn has_name(&self, name: &str) -> bool {
        let rest = name.strip_prefix(&self.method);
        rest.and_then(|rest| rest.strip_prefix(' ')) == Some(&self.template)
    }
}

impl Fitting<'_> {
    fn place(&self) -> (Id, ByteSpan) {
        (self.from.id.clone(), self.operation.span)
    }
}

// What a specification can't tell.
const NOT_VALID: &str = "It isn't a valid API specification.";
const OTHER_VERSION: &str = "Its version of OpenAPI isn't read.";
const OTHER_DOCUMENTS: &str = "Some of its paths are in other documents.";
const LIBRARY: &str = "It uses an HTTP library that isn't read.";
const HIDDEN: &str = "It may have HTTP calls or routes that aren't read.";
const NO_SPECIFICATION: &str = "An API specification couldn't be read, so its links are unknown.";

fn reason_of(reading: &Reading) -> Option<Capability> {
    let unavailable = |reason: &str| Some(Capability::Unavailable(text(reason.to_owned())));
    match reading {
        Reading::Other | Reading::Broken => None,
        Reading::NotValid => unavailable(NOT_VALID),
        Reading::OtherVersion => unavailable(OTHER_VERSION),
        Reading::Read(specification) => {
            let reason = (!specification.is_whole).then(|| OTHER_DOCUMENTS.to_owned());
            Some(partial(reason.into_iter().collect()))
        }
    }
}

/// How much of one file's calls and routes is known.
#[derive(Default)]
struct Counts {
    at_run_time: usize,
    unanswered: usize,
    no_route: usize,
    too_many: usize,
    not_called: usize,
    maybe_called: usize,
    routes_at_run_time: usize,
    uses_library: bool,
    may_hide: bool,
    lacks_specification: bool,
}

impl Counts {
    fn sentences(&self) -> Vec<String> {
        let counted = [
            (
                self.at_run_time,
                "HTTP call is only known at run time.",
                "HTTP calls are only known at run time.",
            ),
            (
                self.unanswered,
                "HTTP call has no handler that was read.",
                "HTTP calls have no handler that was read.",
            ),
            (
                self.no_route,
                "HTTP call matches no route that was read.",
                "HTTP calls match no route that was read.",
            ),
            (
                self.too_many,
                "HTTP call matches too many routes to list.",
                "HTTP calls match too many routes to list.",
            ),
            (
                self.not_called,
                "HTTP route has no caller that was found.",
                "HTTP routes have no caller that was found.",
            ),
            (
                self.maybe_called,
                "HTTP route may have callers that aren't listed.",
                "HTTP routes may have callers that aren't listed.",
            ),
            (
                self.routes_at_run_time,
                "HTTP route is only known at run time.",
                "HTTP routes are only known at run time.",
            ),
        ];
        let counted = counted
            .into_iter()
            .filter(|(count, ..)| *count > 0)
            .map(|(count, one, more)| format!("{count} {}", if count == 1 { one } else { more }));
        let others = [
            (self.uses_library, LIBRARY),
            // The library already says as much.
            (self.may_hide && !self.uses_library, HIDDEN),
            (self.lacks_specification, NO_SPECIFICATION),
        ];
        let others = others.into_iter().filter(|(is_so, _)| *is_so);
        counted
            .chain(others.map(|(_, sentence)| sentence.to_owned()))
            .collect()
    }
}

/// `available` with nothing to say, or `partial` with the sentences.
fn partial(sentences: Vec<String>) -> Capability {
    if sentences.is_empty() {
        Capability::Available
    } else {
        Capability::Partial(text(sentences.join(" ")))
    }
}

fn text(sentence: String) -> Text {
    Text::try_from(sentence).expect("a sentence isn't empty")
}
