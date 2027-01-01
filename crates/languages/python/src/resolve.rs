//! Which file each import means, from the files of one side alone. It runs nothing and reads no
//! installed package.
//!
//! An import leads to a file from the importer's own folder, from the places its project's modules
//! start in, or from those of another project here that it depends on. Only then is it looked for
//! in the rest of the repository, as a guess. What no file here could be is a package from outside,
//! and no gap. Whatever else leads to no file is unresolved, and counted.

use std::{
    cell::{OnceCell, RefCell},
    collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque},
    rc::Rc,
};

use mergemap_language_core::{
    Capability, CapabilityName, CapabilityReport, DependencyEdgeKind, FileFacts, Place,
    ProjectFile, ProjectIndex, ReferenceKind, Resolution, ResolvedEdge, ResolvedTarget,
};

use crate::{
    config::{Config, normal},
    facts::{Module, STAR},
    is_source,
    paths::{folder_of, folders_from, is_inside, join, name_of, within},
    read_back,
    standard::{is_loaded_first, is_standard},
    text,
};

pub const SETTINGS_FILE: &str = "pyproject.toml";

/// The older files that mark a project. They are never read, since one of them is a program.
const OLDER_SETTINGS: [&str; 2] = ["setup.cfg", "setup.py"];

/// A folder's own modules, by the files that hold them, the one Python takes first.
const PACKAGE_FILES: [&str; 2] = ["__init__.py", "__init__.pyi"];
const MODULE_ENDINGS: [&str; 2] = [".py", ".pyi"];

/// What Python gives each package, whatever it binds.
const GIVEN: [&str; 10] = [
    "__builtins__",
    "__cached__",
    "__dict__",
    "__doc__",
    "__file__",
    "__loader__",
    "__name__",
    "__package__",
    "__path__",
    "__spec__",
];

const SOURCE_FOLDER: &str = "src";

/// The most files that `import *` leads through from one package.
const MOST_STARS: usize = 1000;

/// The most folders to look in for one import past its own project.
const MOST_PLACES: usize = 1000;

/// The most projects here to look in for what one depends on.
const MOST_PROJECTS: usize = 1000;

/// Links the imports of one side.
pub fn resolve(index: &ProjectIndex<'_>) -> Resolution {
    let repository = Repository::new(index.files);
    let mut resolution = Resolution::default();
    let mut roots: BTreeMap<&str, Sums> = BTreeMap::new();
    for (position, file) in index.files.iter().enumerate() {
        if !is_source(file.path) {
            continue;
        }
        let around = repository.around(folder_of(file.path));
        let root = repository.projects[around.project].folder;
        let sums = roots.entry(root).or_default();
        sums.files += 1;
        let (Some(facts), Some(module)) = (file.facts, &repository.modules[position]) else {
            sums.unread += 1;
            continue;
        };
        let mut unresolved = 0;
        for (reference, import) in imports(facts, module) {
            let target = match repository.lead(&around, import) {
                Lead::File(position) => ResolvedTarget::File(index.files[position].id.clone()),
                Lead::Guess(position) => {
                    ResolvedTarget::Candidate(index.files[position].id.clone())
                }
                Lead::Nowhere => {
                    unresolved += 1;
                    ResolvedTarget::Unresolved
                }
                Lead::Outside => continue,
            };
            resolution.edges.push(ResolvedEdge {
                source: file.id.clone(),
                reference,
                kind: DependencyEdgeKind::Imports,
                target,
            });
        }
        sums.unresolved += unresolved;
        sums.at_run_time += module.at_run_time;
        sums.cut += usize::from(module.is_cut);
        let gaps = [
            counted(
                unresolved,
                "unresolved reference.",
                "unresolved references.",
            ),
            counted(
                module.at_run_time,
                "import is only known at run time.",
                "imports are only known at run time.",
            ),
            module
                .is_cut
                .then(|| "Part of this file couldn't be read, so it may import more.".to_owned()),
        ];
        let place = Place::File(file.id.clone());
        let report = report(CapabilityName::Semantics, &gaps, false);
        resolution.coverage.push((place, report));
    }
    for (path, sums) in roots {
        let reports = sums
            .reports()
            .map(|report| (Place::Root(path.to_owned()), report));
        resolution.coverage.extend(reports);
    }
    resolution
}

/// What the files of one root add up to.
#[derive(Default)]
struct Sums {
    files: usize,
    unread: usize,
    cut: usize,
    unresolved: usize,
    at_run_time: usize,
}

impl Sums {
    /// Each sentence names the language, since the engine gives a reason only once and another
    /// adapter can have the same number for the same root.
    fn reports(&self) -> [CapabilityReport; 2] {
        let is_unread = self.unread == self.files;
        let unread = counted(
            self.unread,
            "Python file couldn't be read",
            "Python files couldn't be read",
        );
        let cut = counted(
            self.cut,
            "Python file could only be read in part",
            "Python files could only be read in part",
        );
        let syntax = [
            unread.as_ref().map(|gap| format!("{gap}.")),
            cut.as_ref().map(|gap| format!("{gap}.")),
        ];
        let semantics = [
            counted(
                self.unresolved,
                "unresolved reference in Python files.",
                "unresolved references in Python files.",
            ),
            counted(
                self.at_run_time,
                "import in Python files is only known at run time.",
                "imports in Python files are only known at run time.",
            ),
            unread.map(|gap| format!("{gap}, so there may be more imports.")),
            cut.map(|gap| format!("{gap}, so there may be more imports.")),
        ];
        [
            report(CapabilityName::Syntax, &syntax, is_unread),
            report(CapabilityName::Semantics, &semantics, is_unread),
        ]
    }
}

fn counted(count: usize, one: &str, many: &str) -> Option<String> {
    (count > 0).then(|| format!("{count} {}", if count == 1 { one } else { many }))
}

fn report(
    capability: CapabilityName,
    gaps: &[Option<String>],
    is_unavailable: bool,
) -> CapabilityReport {
    let gaps: Vec<&str> = gaps.iter().flatten().map(String::as_str).collect();
    let status = if gaps.is_empty() {
        Capability::Available
    } else if is_unavailable {
        Capability::Unavailable(text(&gaps.join(" ")))
    } else {
        Capability::Partial(text(&gaps.join(" ")))
    };
    CapabilityReport { capability, status }
}

/// What an import asks for.
#[derive(Clone, Copy, Eq, Hash, PartialEq)]
struct Import<'n> {
    /// The dots before it, for a relative one.
    dots: usize,
    /// The module, like `a.b`. Empty for the package that the dots alone mean.
    module: &'n str,
    /// The name it takes from the module, for `from a import b`.
    member: Option<&'n str>,
}

impl<'n> Import<'n> {
    /// Reads a reference's name. The module's part has this length in a `from … import`.
    fn new(name: &'n str, module_length: Option<usize>) -> Self {
        let dots = name.len() - name.trim_start_matches('.').len();
        let (module, member) = match module_length {
            None => (&name[dots..], None),
            Some(length) => {
                let member = name[length..].trim_start_matches('.');
                (&name[dots..length], Some(member))
            }
        };
        Self {
            dots,
            module,
            // `from a import *` leads to the module itself.
            member: member.filter(|member| *member != STAR),
        }
    }

    /// The import of its module alone.
    fn of_module(self) -> Self {
        match (self.member, self.module.rsplit_once('.')) {
            // `import a.b as b` takes `b` from `a`.
            (None, Some((module, _))) => Self { module, ..self },
            _ => Self {
                member: None,
                ..self
            },
        }
    }
}

/// The position of each import among a file's references.
fn imports<'f>(facts: &'f FileFacts, module: &Module) -> impl Iterator<Item = (usize, Import<'f>)> {
    let mut from = module.from.iter().copied().peekable();
    let references = facts.references.iter().enumerate();
    references
        .filter(|(_, reference)| reference.kind == ReferenceKind::Import)
        .map(move |(position, reference)| {
            let length = from.next_if(|(at, _)| *at == position);
            let length = length.map(|(_, length)| length);
            (position, Import::new(reference.name.as_str(), length))
        })
}

/// Where an import leads.
#[derive(Clone, Copy)]
enum Lead {
    /// To the file at this position.
    File(usize),
    /// Perhaps to it.
    Guess(usize),
    /// To a package from outside the repository, or to one of Python's own modules.
    Outside,
    Nowhere,
}

/// What a path without its ending is to an import. The first one wins where a path is several.
#[derive(Clone, Copy, Eq, Ord, PartialEq, PartialOrd)]
enum Here {
    /// A folder with an `__init__.py`, at this position.
    Package(usize),
    Module(usize),
    /// A folder with Python files somewhere below it, and no `__init__.py`.
    Folder,
}

/// What looking for an import from one place gives.
enum Fit {
    File(usize),
    Guess(usize),
    /// The package is here, and has no such part. No other place counts.
    Missing,
    /// It isn't here, and can be in the next place.
    Absent,
}

/// A project of this repository.
struct Project<'p> {
    folder: &'p str,
    /// What it depends on, in order.
    dependencies: Vec<String>,
    /// Those that are projects here, by their positions.
    linked: Vec<usize>,
    /// The folders its modules start in, the first choice first: its own, its `src/` and those its
    /// settings name.
    places: Vec<&'p str>,
    /// The places of the projects here that it depends on, directly or through others.
    beyond: OnceCell<Vec<&'p str>>,
}

/// What the files of a folder share.
struct Around<'p> {
    folder: &'p str,
    project: usize,
    /// The places to look in first.
    places: Vec<&'p str>,
}

/// The files that give a package its names: its own, and those it reads by `import *`.
struct Surface {
    files: Vec<usize>,
    /// Whether it can have a name that none of them shows.
    is_open: bool,
}

/// Every file of one side by what it is to an import, and the projects they're in.
struct Repository<'p> {
    all: &'p [ProjectFile<'p>],
    /// By position, for each Python file that was read.
    modules: Vec<Option<Module>>,
    here: HashMap<&'p str, Here>,
    /// Where each module, package and folder that no package holds is, by its name.
    tops: HashMap<&'p str, Vec<&'p str>>,
    projects: Vec<Project<'p>>,
    project_in: HashMap<&'p str, usize>,
    projects_named: HashMap<String, Vec<usize>>,
    // What has been worked out so far, so each is worked out once.
    arounds: RefCell<HashMap<&'p str, Rc<Around<'p>>>>,
    surfaces: RefCell<HashMap<usize, Rc<Surface>>>,
    /// Where an import leads past its own project, by the project's position.
    farther: RefCell<HashMap<(usize, Import<'p>), Option<Lead>>>,
}

impl<'p> Repository<'p> {
    fn new(files: &'p [ProjectFile<'p>]) -> Self {
        let kept = |file: &ProjectFile<'p>| file.facts.filter(|_| is_source(file.path));
        let mut repository = Self {
            all: files,
            modules: files
                .iter()
                .map(|file| kept(file).map(|facts| read_back(&facts.private)))
                .collect(),
            here: HashMap::new(),
            tops: HashMap::new(),
            projects: Vec::new(),
            project_in: HashMap::new(),
            projects_named: HashMap::new(),
            arounds: RefCell::default(),
            surfaces: RefCell::default(),
            farther: RefCell::default(),
        };
        repository.add_modules();
        repository.add_projects();
        repository
    }

    fn add_modules(&mut self) {
        let of_packages = PACKAGE_FILES
            .map(|name| move |path: &'p str| (name_of(path) == name).then(|| folder_of(path)));
        let of_modules =
            MODULE_ENDINGS.map(|ending| move |path: &'p str| path.strip_suffix(ending));
        // Each path keeps the first thing it gets.
        for path_of in of_packages {
            self.add_files(path_of, Here::Package);
        }
        for path_of in of_modules {
            self.add_files(path_of, Here::Module);
        }
        for file in self.all.iter().filter(|file| is_source(file.path)) {
            for folder in folders_from(folder_of(file.path)) {
                self.here.entry(folder).or_insert(Here::Folder);
            }
        }
        for path in self.here.keys().filter(|path| !path.is_empty()) {
            let folder = folder_of(path);
            if !self.is_package(folder) {
                self.tops.entry(name_of(path)).or_default().push(folder);
            }
        }
    }

    fn add_files(
        &mut self,
        path_of: impl Fn(&'p str) -> Option<&'p str>,
        here: impl Fn(usize) -> Here,
    ) {
        for (position, file) in self.all.iter().enumerate() {
            if let Some(path) = path_of(file.path) {
                self.here.entry(path).or_insert_with(|| here(position));
            }
        }
    }

    fn add_projects(&mut self) {
        // The top of the repository is one, whatever it holds.
        let mut marked = BTreeSet::from([""]);
        let mut configs: HashMap<&str, Config> = HashMap::new();
        for file in self.all {
            let (folder, name) = (folder_of(file.path), name_of(file.path));
            if name == SETTINGS_FILE {
                let config = file
                    .facts
                    .map_or_else(Config::unread, |facts| read_back(&facts.private));
                if config.is_project {
                    marked.insert(folder);
                }
                configs.insert(folder, config);
            } else if OLDER_SETTINGS.contains(&name) && !self.is_package(folder) {
                // A package can have an ordinary module with the name `setup`.
                marked.insert(folder);
            }
        }
        for folder in marked {
            let config = configs.remove(folder).unwrap_or_default();
            let position = self.projects.len();
            self.project_in.insert(folder, position);
            if let Some(name) = config.name {
                self.projects_named.entry(name).or_default().push(position);
            }
            let sources = config.sources.iter().map(String::as_str);
            let mut seen = HashSet::new();
            let places = [".", SOURCE_FOLDER]
                .into_iter()
                .chain(sources)
                .filter_map(|source| self.here.get_key_value(join(folder, source)?.as_str()))
                .map(|(place, _)| *place)
                .filter(|place| seen.insert(*place))
                .collect();
            self.projects.push(Project {
                folder,
                dependencies: config.dependencies,
                linked: Vec::new(),
                places,
                beyond: OnceCell::new(),
            });
        }
        for project in &mut self.projects {
            let named = project.dependencies.iter();
            let named = named.filter_map(|name| self.projects_named.get(name));
            // Two projects with one name say nothing of which one is meant.
            let linked = named.filter(|named| named.len() == 1).flatten().copied();
            project.linked = linked.collect();
        }
    }

    /// Whether a folder is a package that holds others. The top of the repository never counts as
    /// one, since nothing here says what its name is.
    fn is_package(&self, folder: &str) -> bool {
        !folder.is_empty() && matches!(self.here.get(folder), Some(Here::Package(_)))
    }

    fn around(&self, folder: &'p str) -> Rc<Around<'p>> {
        if let Some(known) = self.arounds.borrow().get(folder) {
            return Rc::clone(known);
        }
        let mut above = folders_from(folder);
        let project = above.find_map(|folder| self.project_in.get(folder).copied());
        let project = project.expect("the top of the repository is a project");
        let Project {
            folder: root,
            places,
            ..
        } = &self.projects[project];
        // In a folder whose modules start there, no folder further in is a start of its own.
        let has_start = places
            .iter()
            .any(|place| place != root && is_inside(folder, place));
        let own = folders_from(folder)
            .find(|folder| !self.is_package(folder))
            .filter(|_| !has_start);
        let others = places.iter().copied().filter(|place| Some(*place) != own);
        let around = Rc::new(Around {
            folder,
            project,
            places: own.into_iter().chain(others).collect(),
        });
        let known = Rc::clone(&around);
        self.arounds.borrow_mut().insert(folder, known);
        around
    }

    /// The places of every project here that this one depends on, the nearest dependency first.
    fn beyond(&self, project: usize) -> &[&'p str] {
        self.projects[project].beyond.get_or_init(|| {
            let mut is_seen = vec![false; self.projects.len()];
            is_seen[project] = true;
            let mut count = 0;
            let mut waiting = VecDeque::from([project]);
            let mut places = Vec::new();
            while let Some(next) = waiting.pop_front() {
                if next != project {
                    places.extend(&self.projects[next].places);
                }
                if places.len() >= MOST_PLACES {
                    places.truncate(MOST_PLACES);
                    break;
                }
                for linked in &self.projects[next].linked {
                    if count == MOST_PROJECTS {
                        break;
                    }
                    if !is_seen[*linked] {
                        is_seen[*linked] = true;
                        count += 1;
                        waiting.push_back(*linked);
                    }
                }
            }
            places
        })
    }

    fn lead(&self, around: &Around<'p>, import: Import<'p>) -> Lead {
        if import.dots > 0 {
            let place = folders_from(around.folder).nth(import.dots - 1);
            return match place.map(|place| self.fit(place, import)) {
                Some(Fit::File(position)) => Lead::File(position),
                Some(Fit::Guess(position)) => Lead::Guess(position),
                Some(Fit::Missing | Fit::Absent) | None => Lead::Nowhere,
            };
        }
        let first = import.module.split('.').next().unwrap_or_default();
        let project = &self.projects[around.project];
        if is_standard(first) {
            return self.lead_past_standard(&project.places, first, import);
        }
        let found = self
            .search(&around.places, import)
            .or_else(|| self.farther(around.project, first, import));
        match found {
            Some(lead @ (Lead::File(_) | Lead::Guess(_))) => lead,
            _ if self.is_from_outside(project, first) => Lead::Outside,
            Some(lead) => lead,
            None if self.is_top(around, first) => Lead::Nowhere,
            None => Lead::Outside,
        }
    }

    /// Which of two modules with the name of a standard one wins depends on how the program starts.
    fn lead_past_standard(&self, places: &[&'p str], first: &str, import: Import<'p>) -> Lead {
        if is_loaded_first(first) {
            return Lead::Outside;
        }
        let mut places = places.iter().filter(|place| {
            let here = self.here.get(within(place, first).as_str());
            matches!(here, Some(Here::Package(_) | Here::Module(_)))
        });
        let found = places.find_map(|place| match self.fit(place, import) {
            Fit::File(position) | Fit::Guess(position) => Some(position),
            Fit::Missing | Fit::Absent => None,
        });
        found.map_or(Lead::Outside, Lead::Guess)
    }

    /// Looks in these places in order, or gives nothing when the import is in none of them.
    fn search(&self, places: &[&'p str], import: Import<'p>) -> Option<Lead> {
        let mut found = None;
        for place in places {
            let lead = match (self.fit(place, import), found) {
                (Fit::File(position), None) => Lead::File(position),
                (Fit::Guess(position), None) => Lead::Guess(position),
                // A part that is gone never leads to another package of the same name.
                (Fit::Missing, None) => return Some(Lead::Nowhere),
                (Fit::File(other), Some(Lead::File(position))) if other != position => {
                    return Some(Lead::Guess(position));
                }
                _ => continue,
            };
            found = Some(lead);
        }
        found
    }

    /// Looks past an import's own project: in those it depends on, then anywhere.
    fn farther(&self, project: usize, first: &str, import: Import<'p>) -> Option<Lead> {
        let key = (project, import);
        if let Some(known) = self.farther.borrow().get(&key) {
            return *known;
        }
        let found = self.search(self.beyond(project), import).or_else(|| {
            let is_outside = self.is_from_outside(&self.projects[project], first);
            (!is_outside).then(|| self.anywhere(first, import))?
        });
        self.farther.borrow_mut().insert(key, found);
        found
    }

    /// The one file of the repository that an import fits, as a guess. A name that starts in too
    /// many folders gets none.
    fn anywhere(&self, first: &str, import: Import<'p>) -> Option<Lead> {
        let places = self.tops.get(first)?;
        if places.len() > MOST_PLACES {
            return Some(Lead::Nowhere);
        }
        let mut found = None;
        for place in places {
            if let Fit::File(position) | Fit::Guess(position) = self.fit(place, import)
                && found.replace(position).is_some_and(|it| it != position)
            {
                return Some(Lead::Nowhere);
            }
        }
        found.map(Lead::Guess)
    }

    /// Whether a project declares a dependency of this name, and no project here is it.
    fn is_from_outside(&self, project: &Project<'_>, first: &str) -> bool {
        let name = normal(first);
        project.dependencies.binary_search(&name).is_ok()
            && !self.projects_named.contains_key(&name)
    }

    /// Whether the repository has something that the first part of an import can mean.
    fn is_top(&self, around: &Around<'_>, first: &str) -> bool {
        let here = |place: &str| self.here.get(within(place, first).as_str());
        let tops = self.tops.get(first).into_iter().flatten();
        tops.copied()
            .any(|place| matches!(here(place), Some(Here::Package(_) | Here::Module(_))))
            || around.places.iter().any(|place| here(place).is_some())
    }

    /// What an import means when its module starts in this folder.
    fn fit(&self, place: &str, import: Import<'_>) -> Fit {
        let Some(mut here) = self.here.get(place).copied() else {
            return Fit::Absent;
        };
        let mut path = place.to_owned();
        // A package with an `__init__.py` is in one place, unless it says otherwise. Until there is
        // one, the next place can have the rest of the name.
        let mut is_spread = true;
        let lost = |is_spread| if is_spread { Fit::Absent } else { Fit::Missing };
        for part in import.module.split('.').filter(|part| !part.is_empty()) {
            path = within(&path, part);
            let next = self.here.get(path.as_str()).copied();
            let Some(next) = next.filter(|_| !matches!(here, Here::Module(_))) else {
                return lost(is_spread);
            };
            here = next;
            is_spread &= match here {
                Here::Package(position) => self.binds(position, "__path__"),
                Here::Module(_) => false,
                Here::Folder => true,
            };
        }
        match (here, import.member) {
            (Here::Package(position), Some(member)) => self
                .member(position, &path, member)
                .unwrap_or_else(|| lost(is_spread)),
            (Here::Package(position) | Here::Module(position), _) => Fit::File(position),
            (Here::Folder, Some(member)) => self
                .submodule(&path, member)
                .map_or_else(|| lost(is_spread), Fit::File),
            // No one file is the folder itself.
            (Here::Folder, None) => lost(is_spread),
        }
    }

    fn binds(&self, file: usize, name: &str) -> bool {
        let module = self.modules[file].as_ref();
        module.is_some_and(|module| module.binds(name))
    }

    fn submodule(&self, folder: &str, name: &str) -> Option<usize> {
        match self.here.get(within(folder, name).as_str())? {
            Here::Package(position) | Here::Module(position) => Some(*position),
            Here::Folder => None,
        }
    }

    /// What a name taken from a package means: what the package binds, or else its submodule.
    fn member(&self, package: usize, path: &str, name: &str) -> Option<Fit> {
        let surface = self.surface(package);
        let submodule = self.submodule(path, name);
        // An import of the submodule itself binds the name to the submodule, as Python would.
        let (mut is_bound, mut is_kept) = (GIVEN.contains(&name), false);
        for file in &surface.files {
            let Some(module) = &self.modules[*file] else {
                continue;
            };
            is_bound |= module.binds(name);
            for reference in module.kept_as(name) {
                let source = self.lead_of(*file, module, reference, Import::of_module);
                let is_own = matches!(source, Lead::File(it) | Lead::Guess(it) if it == package);
                is_kept |= is_own;
                is_bound |= !is_own;
            }
        }
        match submodule {
            Some(submodule) if !is_bound => Some(Fit::File(submodule)),
            Some(submodule) if is_kept => Some(Fit::Guess(submodule)),
            _ if is_bound => Some(Fit::File(package)),
            _ => surface.is_open.then_some(Fit::Guess(package)),
        }
    }

    /// Follows each `import *` of a package, with a list of its own, since they can form a ring.
    fn surface(&self, package: usize) -> Rc<Surface> {
        if let Some(known) = self.surfaces.borrow().get(&package) {
            return Rc::clone(known);
        }
        let mut is_open = self.binds(package, "__getattr__");
        let mut files = vec![package];
        let mut seen = HashSet::from([package]);
        let mut next = 0;
        while let Some(file) = files.get(next).copied() {
            next += 1;
            let Some(module) = &self.modules[file] else {
                is_open = true;
                continue;
            };
            is_open |= module.calls_globals || module.is_cut;
            for star in &module.stars {
                let lead = self.lead_of(file, module, *star, |import| import);
                is_open |= !matches!(lead, Lead::File(_));
                if let Lead::File(source) | Lead::Guess(source) = lead
                    && seen.insert(source)
                {
                    if files.len() == MOST_STARS {
                        is_open = true;
                        break;
                    }
                    files.push(source);
                }
            }
        }
        let surface = Rc::new(Surface { files, is_open });
        let known = Rc::clone(&surface);
        self.surfaces.borrow_mut().insert(package, known);
        surface
    }

    /// Where one import of a file leads, or a part of it. It has to ask for no name of a package, or
    /// the answer could depend on itself.
    fn lead_of(
        &self,
        file: usize,
        module: &Module,
        reference: usize,
        part: impl Fn(Import<'p>) -> Import<'p>,
    ) -> Lead {
        let file = &self.all[file];
        let Some(facts) = file.facts else {
            return Lead::Nowhere;
        };
        let length = module.length_of(reference);
        let import = Import::new(facts.references[reference].name.as_str(), length);
        let around = self.around(folder_of(file.path));
        self.lead(&around, part(import))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_parts_of_an_import() {
        for (name, length, dots, module, member) in [
            ("a.b", None, 0, "a.b", None),
            ("a.b", Some(1), 0, "a", Some("b")),
            (".b", Some(1), 1, "", Some("b")),
            ("..a.b.c", Some(5), 2, "a.b", Some("c")),
            ("a.*", Some(1), 0, "a", None),
            ("..*", Some(2), 2, "", None),
        ] {
            let import = Import::new(name, length);
            let found = (import.dots, import.module, import.member);
            assert_eq!(found, (dots, module, member), "{name}");
        }
    }
}
