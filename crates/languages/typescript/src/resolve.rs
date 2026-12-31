//! Which file each import means, from the files of one side alone. It runs nothing and reads no
//! `node_modules`.
//!
//! An import leads to a file by a relative path, by an alias of the config its file has, or by the
//! name of a package of the same repository. A package from outside is no gap. Whatever else
//! leads to no file is unresolved, and counted.

use std::{
    cell::RefCell,
    cmp::Reverse,
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    rc::Rc,
};

use mergemap_language_core::{
    Capability, CapabilityName, CapabilityReport, DependencyEdgeKind, FileFacts, Place,
    ProjectFile, ProjectIndex, ReferenceKind, Resolution, ResolvedEdge, ResolvedTarget,
};
use serde::{Deserialize, Serialize};

use crate::{
    config::{Config, Origin, Package, read_back},
    paths::{Glob, folder_of, folders_from, inside, join, name_of},
    text,
};

pub const PACKAGE_FILE: &str = "package.json";
pub const JSON: &str = "json";

/// The files that mark a project root. The first one counts where a folder has both.
const ROOT_FILES: [&str; 2] = ["tsconfig.json", "jsconfig.json"];

/// The most files one after another that `extends` leads through.
const LONGEST_CHAIN: usize = 32;

/// The longest target to look for once its `*` is filled, in bytes: no system takes a longer path.
const LONGEST_TARGET: usize = 4096;

/// What an import can leave out at the end of a path, the first choice first.
const ADDED: [&str; 7] = [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".json", ".vue"];

/// The TypeScript files that a JavaScript file can be built from.
const SOURCES: [(&str, &[&str]); 4] = [
    (".js", &[".ts", ".tsx", ".d.ts"]),
    (".jsx", &[".tsx", ".ts", ".d.ts"]),
    (".mjs", &[".mts", ".d.mts"]),
    (".cjs", &[".cts", ".d.cts"]),
];

/// The JavaScript file beside a declaration file that a build writes.
const DECLARATIONS: [(&str, &str); 3] = [(".d.ts", ".js"), (".d.mts", ".mjs"), (".d.cts", ".cjs")];

/// Stands for the folder of the config that applies, in a config that others extend.
const CONFIG_FOLDER: &str = "${configDir}";

/// Node's own modules that an import can name without `node:`.
const NODE_MODULES: [&str; 54] = [
    "assert",
    "assert/strict",
    "async_hooks",
    "buffer",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "dns/promises",
    "domain",
    "events",
    "fs",
    "fs/promises",
    "http",
    "http2",
    "https",
    "inspector",
    "inspector/promises",
    "module",
    "net",
    "os",
    "path",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "process",
    "punycode",
    "querystring",
    "readline",
    "readline/promises",
    "repl",
    "stream",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "sys",
    "timers",
    "timers/promises",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "util/types",
    "v8",
    "vm",
    "wasi",
    "worker_threads",
    "zlib",
];

/// What `extract` found of a source file that its references don't say.
#[derive(Default, Deserialize, PartialEq, Serialize)]
pub struct Unlinked {
    /// How many imports name their module only when they run.
    pub at_run_time: usize,
    /// How many have an empty name, which no reference can hold.
    pub unnamed: usize,
    /// Whether part of the file couldn't be read.
    pub is_cut: bool,
}

/// Links the imports of one side. `is_source` says which paths have imports.
pub fn resolve(index: &ProjectIndex<'_>, is_source: impl Fn(&str) -> bool) -> Resolution {
    let project = Project::new(index.files);
    let mut resolution = Resolution::default();
    let mut roots: BTreeMap<&str, Sums> = BTreeMap::new();
    for path in project.files.keys() {
        if ROOT_FILES.contains(&name_of(path)) {
            roots.entry(folder_of(path)).or_default();
        }
    }
    let mut surroundings: HashMap<&str, Surroundings<'_>> = HashMap::new();
    for file in index.files.iter().filter(|file| is_source(file.path)) {
        let folder = folder_of(file.path);
        let around = surroundings
            .entry(folder)
            .or_insert_with(|| project.around(folder));
        let sums = roots.entry(around.root).or_default();
        sums.files += 1;
        let Some(facts) = file.facts else {
            sums.unread += 1;
            continue;
        };
        let unlinked: Unlinked = read_back(&facts.private);
        let mut unresolved = unlinked.unnamed;
        let config = around.config_of(file.path);
        for (reference, name) in imports(facts) {
            let target = match project.lead(around, config, name) {
                Lead::File(position) => ResolvedTarget::File(index.files[position].id.clone()),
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
        sums.at_run_time += unlinked.at_run_time;
        sums.cut += usize::from(unlinked.is_cut);
        let gaps = [
            unresolved_gap(unresolved),
            run_time_gap(unlinked.at_run_time),
            unlinked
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

/// The position and the name of each import of a file.
fn imports(facts: &FileFacts) -> impl Iterator<Item = (usize, &str)> {
    let references = facts.references.iter().enumerate();
    references
        .filter(|(_, reference)| reference.kind == ReferenceKind::Import)
        .map(|(position, reference)| (position, reference.name.as_str()))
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
    fn reports(&self) -> [CapabilityReport; 2] {
        let is_unread = self.files > 0 && self.unread == self.files;
        let unread = counted(
            self.unread,
            "file couldn't be read",
            "files couldn't be read",
        );
        let cut = counted(
            self.cut,
            "file could only be read in part",
            "files could only be read in part",
        );
        let syntax = [
            unread.as_ref().map(|gap| format!("{gap}.")),
            cut.as_ref().map(|gap| format!("{gap}.")),
        ];
        let semantics = [
            unresolved_gap(self.unresolved),
            run_time_gap(self.at_run_time),
            unread.map(|gap| format!("{gap}, so there may be more imports.")),
            cut.map(|gap| format!("{gap}, so there may be more imports.")),
        ];
        [
            report(CapabilityName::Syntax, &syntax, is_unread),
            report(CapabilityName::Semantics, &semantics, is_unread),
        ]
    }
}

fn unresolved_gap(count: usize) -> Option<String> {
    counted(count, "unresolved reference.", "unresolved references.")
}

fn run_time_gap(count: usize) -> Option<String> {
    counted(
        count,
        "import is only known at run time.",
        "imports are only known at run time.",
    )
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

/// Where an import leads.
enum Lead {
    /// To the file at this position.
    File(usize),
    /// To a package from outside the repository, or to Node.
    Outside,
    Nowhere,
}

/// Every file of one side by its path, and what its JSON files set.
struct Project<'p> {
    all: &'p [ProjectFile<'p>],
    files: HashMap<&'p str, usize>,
    configs: HashMap<&'p str, Config>,
    /// The configs of each folder whose name starts with `tsconfig`, by name.
    configs_in: HashMap<&'p str, Vec<&'p str>>,
    packages: Vec<LocalPackage<'p>>,
    package_in: HashMap<&'p str, usize>,
    packages_named: HashMap<String, Vec<usize>>,
    /// The settings that apply for each config asked for, so each is worked out once.
    settings: RefCell<HashMap<&'p str, Rc<Settings>>>,
    /// The same for what each config's build writes.
    outputs: RefCell<HashMap<&'p str, Rc<Outputs>>>,
}

/// A package of this repository.
struct LocalPackage<'p> {
    folder: &'p str,
    name: Option<String>,
    mains: Vec<String>,
    exports: Option<Patterns<Vec<String>>>,
    imports: Patterns<Vec<String>>,
    dependencies: HashMap<String, Origin>,
    workspaces: Vec<String>,
}

/// What the files of a folder share.
struct Surroundings<'p> {
    folder: &'p str,
    /// The packages whose folder holds this one, the nearest first.
    packages: Vec<usize>,
    /// The folder of the nearest root file.
    root: &'p str,
    /// The root's config, then those it refers to.
    configs: Vec<Rc<Settings>>,
}

/// The settings of a config, with those of every file it extends.
#[derive(Default)]
struct Settings {
    base_url: Option<String>,
    /// Each target with the folder it starts from.
    paths: Patterns<Vec<(String, String)>>,
    files: HashSet<String>,
    include: Vec<Glob>,
    exclude: Vec<Glob>,
}

/// Where the build of a config writes, and where its sources start.
struct Outputs {
    folders: Vec<String>,
    root: Option<String>,
}

/// What an `extends` does with a file that only a build writes.
#[derive(Clone, Copy)]
enum Unbuilt {
    /// Takes the config it's built from.
    Follow,
    /// Skips it. Finding its source reads the configs of its package, so those have to skip.
    Skip,
}

/// Values by name, where one `*` in a name takes any text.
struct Patterns<T> {
    exact: HashMap<String, T>,
    /// The text before and after each `*`, the longest text before it first. Those that are as long
    /// stay in the order they came in.
    open: Vec<(String, String, T)>,
}

impl<T> Default for Patterns<T> {
    fn default() -> Self {
        Self::new(Vec::new())
    }
}

impl<T> Patterns<T> {
    fn new(entries: Vec<(String, T)>) -> Self {
        let mut exact = HashMap::new();
        let mut open = Vec::new();
        for (key, value) in entries {
            match key.split_once('*') {
                None => {
                    exact.insert(key, value);
                }
                Some((before, after)) if !after.contains('*') => {
                    open.push((before.to_owned(), after.to_owned(), value));
                }
                Some(_) => {}
            }
        }
        open.sort_by_key(|(before, _, _)| Reverse(before.len()));
        Self { exact, open }
    }

    /// The value for a name, and what the `*` took.
    fn find<'n>(&self, name: &'n str) -> Option<(&T, &'n str)> {
        if let Some(value) = self.exact.get(name) {
            return Some((value, ""));
        }
        self.open.iter().find_map(|(before, after, value)| {
            let taken = name.strip_prefix(before.as_str())?;
            Some((value, taken.strip_suffix(after.as_str())?))
        })
    }
}

impl<'p> Project<'p> {
    fn new(files: &'p [ProjectFile<'p>]) -> Self {
        let mut project = Self {
            all: files,
            files: HashMap::new(),
            configs: HashMap::new(),
            configs_in: HashMap::new(),
            packages: Vec::new(),
            package_in: HashMap::new(),
            packages_named: HashMap::new(),
            settings: RefCell::default(),
            outputs: RefCell::default(),
        };
        for (position, file) in files.iter().enumerate() {
            project.files.insert(file.path, position);
            let (folder, name) = (folder_of(file.path), name_of(file.path));
            let settings = file.facts.map_or("", |facts| facts.private.as_str());
            if name == PACKAGE_FILE {
                project.add_package(folder, read_back(settings));
            } else if is_json(name) {
                project.configs.insert(file.path, read_back(settings));
                if name.starts_with("tsconfig") {
                    project
                        .configs_in
                        .entry(folder)
                        .or_default()
                        .push(file.path);
                }
            }
        }
        for configs in project.configs_in.values_mut() {
            configs.sort_unstable();
        }
        project
    }

    fn add_package(&mut self, folder: &'p str, mut package: Package) {
        // Of two entries with the same text before their `*`, Node takes the longer one.
        for entries in [package.exports.as_mut(), Some(&mut package.imports)] {
            entries
                .into_iter()
                .for_each(|entries| entries.sort_by_key(|(key, _)| Reverse(key.len())));
        }
        let position = self.packages.len();
        if let Some(name) = &package.name {
            let named = self.packages_named.entry(name.clone()).or_default();
            named.push(position);
        }
        let mut dependencies = HashMap::new();
        for (name, origin) in package.dependencies {
            let known = dependencies.entry(name).or_insert(origin);
            // One list can name a range, and another the place here. The place says more.
            *known = match (*known, origin) {
                (Origin::Workspace, _) | (_, Origin::Workspace) => Origin::Workspace,
                (Origin::Path, _) | (_, Origin::Path) => Origin::Path,
                (Origin::Outside, Origin::Outside) => Origin::Outside,
            };
        }
        self.package_in.insert(folder, position);
        self.packages.push(LocalPackage {
            folder,
            name: package.name,
            mains: package.mains,
            exports: package.exports.map(Patterns::new),
            imports: Patterns::new(package.imports),
            dependencies,
            workspaces: package.workspaces,
        });
    }

    fn around(&self, folder: &'p str) -> Surroundings<'p> {
        let config = folders_from(folder).find_map(|folder| {
            let named = |name: &&str| join(folder, name).and_then(|path| self.config_at(&path));
            ROOT_FILES.iter().find_map(named)
        });
        Surroundings {
            folder,
            packages: self.packages_above(folder),
            root: config.map_or("", folder_of),
            configs: config.map_or_else(Vec::new, |config| self.configs_from(config)),
        }
    }

    fn packages_above(&self, folder: &str) -> Vec<usize> {
        let folders = folders_from(folder);
        folders
            .filter_map(|folder| self.package_in.get(folder).copied())
            .collect()
    }

    /// The path of the config here, as the project holds it.
    fn config_at(&self, path: &str) -> Option<&'p str> {
        self.configs.get_key_value(path).map(|(path, _)| *path)
    }

    /// A root's config, then those its `references` lead to, breadth first.
    fn configs_from(&self, root: &'p str) -> Vec<Rc<Settings>> {
        let mut seen = HashSet::from([root]);
        let mut waiting = VecDeque::from([root]);
        let mut found = Vec::new();
        while let Some(path) = waiting.pop_front() {
            found.push(self.settings_of(path));
            for reference in &self.configs[path].references {
                let next = join(folder_of(path), reference).and_then(|target| {
                    self.config_at(&target)
                        .or_else(|| self.config_at(&join(&target, ROOT_FILES[0])?))
                });
                waiting.extend(next.filter(|next| seen.insert(next)));
            }
        }
        found
    }

    /// The settings that apply when a config is used, with what it extends.
    fn settings_of(&self, path: &'p str) -> Rc<Settings> {
        if let Some(known) = self.settings.borrow().get(path) {
            return Rc::clone(known);
        }
        let settings = Rc::new(self.read_settings(path));
        let known = Rc::clone(&settings);
        self.settings.borrow_mut().insert(path, known);
        settings
    }

    /// What the build of a config writes. A config that it extends counts only when it's there as it
    /// is, or a row of packages could lead from one to the next without end.
    fn outputs_of(&self, path: &'p str) -> Rc<Outputs> {
        if let Some(known) = self.outputs.borrow().get(path) {
            return Rc::clone(known);
        }
        let chain = self.chain_of(path, Unbuilt::Skip);
        let outputs = Rc::new(outputs(&chain, folder_of(path)));
        let known = Rc::clone(&outputs);
        self.outputs.borrow_mut().insert(path, known);
        outputs
    }

    /// A config, then each file it extends, with the folder of each. The first one that sets a
    /// setting wins, so the last file of an `extends` comes before the others.
    fn chain_of(&self, path: &'p str, unbuilt: Unbuilt) -> Vec<(&'p str, &Config)> {
        let mut chain = Vec::new();
        let mut seen = HashSet::new();
        let mut waiting = vec![(path, 0)];
        while let Some((path, depth)) = waiting.pop() {
            // What a file sets counts where it's first met, and a file can extend itself.
            if !seen.insert(path) {
                continue;
            }
            let config = &self.configs[path];
            let folder = folder_of(path);
            chain.push((folder, config));
            if depth < LONGEST_CHAIN {
                let names = config.extends.iter();
                let extended = names.filter_map(|name| self.extended(folder, name, unbuilt));
                waiting.extend(extended.map(|next| (next, depth + 1)));
            }
        }
        chain
    }

    fn read_settings(&self, path: &'p str) -> Settings {
        let chain = self.chain_of(path, Unbuilt::Follow);
        let list = |setting: fn(&Config) -> &Option<Vec<String>>| first_set(&chain, setting);

        let applies_in = folder_of(path);
        let place = |setting: (&str, &String)| place(applies_in, setting);
        let places = |(folder, values): (&str, &Vec<String>)| -> Vec<String> {
            let placed = values.iter().filter_map(|value| place((folder, value)));
            placed.collect()
        };
        let base_url = first_set(&chain, |config| &config.base_url).and_then(place);
        let paths =
            first_set(&chain, |config| &config.paths).map_or_else(Vec::new, |(folder, paths)| {
                let start = base_url.as_deref().unwrap_or(folder);
                let from = |target: &String| match target.strip_prefix(CONFIG_FOLDER) {
                    Some(rest) => (applies_in.to_owned(), format!(".{rest}")),
                    None => (start.to_owned(), target.clone()),
                };
                let entries = paths.iter();
                entries
                    .map(|(key, targets)| (key.clone(), targets.iter().map(from).collect()))
                    .collect()
            });
        let everything = || join(applies_in, "**/*").into_iter().collect();
        let files = list(|config| &config.files);
        let include = match (list(|config| &config.include), files) {
            (Some(include), _) => places(include),
            (None, Some(_)) => Vec::new(),
            (None, None) => everything(),
        };
        let exclude = list(|config| &config.exclude)
            .map_or_else(|| outputs(&chain, applies_in).folders, places);
        Settings {
            base_url,
            paths: Patterns::new(paths),
            files: files.map(places).into_iter().flatten().collect(),
            include: include.iter().map(|it| Glob::included(it)).collect(),
            exclude: exclude.iter().map(|it| Glob::excluded(it)).collect(),
        }
    }

    /// The config that an `extends` in this folder names.
    fn extended(&self, folder: &str, name: &str, unbuilt: Unbuilt) -> Option<&'p str> {
        if name.starts_with('.') {
            return self.config_named(&join(folder, name)?);
        }
        let (package, rest) = split_package(name)?;
        let package = self.linked_package(&self.packages_above(folder), package)?;
        if rest.is_empty() {
            return self.config_at(&join(package.folder, ROOT_FILES[0])?);
        }
        let targets = match &package.exports {
            Some(exports) => targets_of(exports, &entry_of(rest))?.collect(),
            None => vec![rest.to_owned()],
        };
        targets.iter().find_map(|target| {
            let path = join(package.folder, target)?;
            self.config_named(&path).or_else(|| match unbuilt {
                Unbuilt::Follow => {
                    let source = self.source_of(package.folder, &path)?;
                    self.config_at(self.all[source].path)
                }
                Unbuilt::Skip => None,
            })
        })
    }

    /// The config at a path that can leave out its `.json`.
    fn config_named(&self, path: &str) -> Option<&'p str> {
        self.config_at(path)
            .or_else(|| self.config_at(&format!("{path}.json")))
    }

    fn lead(&self, around: &Surroundings<'p>, config: Option<&Settings>, name: &str) -> Lead {
        // A bundler reads what follows a `?`, as in `./logo.svg?url`.
        let bare = name.split_once('?').map_or(name, |(bare, _)| bare);
        let found = self
            .find(around, config, name)
            .or_else(|| (bare != name).then(|| self.find(around, config, bare))?);
        match found {
            Some(position) => Lead::File(position),
            None if self.is_outside(around, bare) => Lead::Outside,
            None => Lead::Nowhere,
        }
    }

    /// The file an import means, by the first rule that leads to one.
    fn find(
        &self,
        around: &Surroundings<'p>,
        config: Option<&Settings>,
        name: &str,
    ) -> Option<usize> {
        if is_relative(name) {
            return self.at(around.folder, name);
        }
        let by_config = config.and_then(|config| {
            let alias = config.paths.find(name).and_then(|(targets, taken)| {
                let mut targets = targets.iter();
                targets.find_map(|(folder, target)| self.at(folder, &filled(target, 1, taken)?))
            });
            alias.or_else(|| self.at(config.base_url.as_deref()?, name))
        });
        by_config.or_else(|| {
            if name.starts_with('#') {
                let package = &self.packages[*around.packages.first()?];
                return self.target_of(package, &package.imports, name);
            }
            let (package, rest) = split_package(name)?;
            let package = self.linked_package(&around.packages, package)?;
            self.file_of_package(package, rest)
        })
    }

    /// The file that a name means from a folder, with the endings it can leave out.
    fn at(&self, folder: &str, name: &str) -> Option<usize> {
        let path = join(folder, name)?;
        self.file_named(name, &path)
            .or_else(|| {
                let package = self.package_in.get(path.as_str());
                package.and_then(|package| self.main_of(&self.packages[*package]))
            })
            .or_else(|| self.main_in(&path))
    }

    /// The file at a path, unless the name it comes from is a folder's. `.` and `./a/` are, whatever
    /// is beside them.
    fn file_named(&self, name: &str, path: &str) -> Option<usize> {
        let is_folder = matches!(name_of(name), "" | "." | "..");
        (!is_folder).then(|| self.file(path)).flatten()
    }

    fn file(&self, path: &str) -> Option<usize> {
        let sources = SOURCES.iter().find_map(|(built, sources)| {
            let stem = path.strip_suffix(built)?;
            self.any_of(stem, sources)
        });
        sources
            .or_else(|| self.files.get(path).copied())
            .or_else(|| self.any_of(path, &ADDED))
    }

    fn any_of(&self, stem: &str, endings: &[&str]) -> Option<usize> {
        let mut paths = endings.iter().map(|ending| format!("{stem}{ending}"));
        paths.find_map(|path| self.files.get(path.as_str()).copied())
    }

    /// The `index` file of a folder.
    fn main_in(&self, folder: &str) -> Option<usize> {
        self.any_of(&join(folder, "index")?, &ADDED)
    }

    /// The main file of a package, without its `exports`.
    fn main_of(&self, package: &LocalPackage<'_>) -> Option<usize> {
        let mut mains = package.mains.iter();
        let named = mains.find_map(|main| {
            let path = join(package.folder, main)?;
            self.file_named(main, &path)
                .or_else(|| self.main_in(&path))
                .or_else(|| self.source_of(package.folder, &path))
        });
        named.or_else(|| self.main_in(package.folder))
    }

    /// The package of this repository that a name means for sure, for a file inside of others.
    fn linked_package(&self, above: &[usize], name: &str) -> Option<&LocalPackage<'p>> {
        let [only] = self.packages_named.get(name)?[..] else {
            return None;
        };
        let package = &self.packages[only];
        let above = || above.iter().map(|position| &self.packages[*position]);
        let own = above().find(|it| it.name.is_some() || !it.workspaces.is_empty());
        let is_own = own.is_some_and(|own| own.folder == package.folder);
        let is_declared = above().any(|it| it.dependencies.get(name) == Some(&Origin::Workspace));
        let shares_workspace = || {
            // The files of the workspace's own package find its members too.
            above().any(|root| {
                root.has_member(package.folder)
                    && own
                        .is_some_and(|own| own.folder == root.folder || root.has_member(own.folder))
            })
        };
        (is_own || is_declared || shares_workspace()).then_some(package)
    }

    fn file_of_package(&self, package: &LocalPackage<'_>, rest: &str) -> Option<usize> {
        if let Some(exports) = &package.exports {
            return self.target_of(package, exports, &entry_of(rest));
        }
        if rest.is_empty() {
            return self.main_of(package);
        }
        self.at_or_source(package.folder, rest)
    }

    /// The first target of an entry in `exports` or `imports` that leads to a file.
    fn target_of(
        &self,
        package: &LocalPackage<'_>,
        entries: &Patterns<Vec<String>>,
        name: &str,
    ) -> Option<usize> {
        targets_of(entries, name)?.find_map(|target| self.at_or_source(package.folder, &target))
    }

    fn at_or_source(&self, folder: &str, name: &str) -> Option<usize> {
        self.at(folder, name)
            .or_else(|| self.source_of(folder, &join(folder, name)?))
    }

    /// The source of a file that a package's build writes, by the folders its own configs name.
    fn source_of(&self, package: &str, built: &str) -> Option<usize> {
        let configs = self.configs_in.get(package)?;
        configs.iter().find_map(|config| {
            let outputs = self.outputs_of(config);
            outputs.folders.iter().find_map(|output| {
                let rest = inside(built, output)?;
                let from = |folder: &str| self.source_at(&join(folder, rest)?);
                match &outputs.root {
                    Some(root) => from(root),
                    None => from(package).or_else(|| from(&join(package, "src")?)),
                }
            })
        })
    }

    /// The source of a built file, once its path is moved to where the sources are.
    fn source_at(&self, path: &str) -> Option<usize> {
        let mut declarations = DECLARATIONS.iter();
        let built = declarations.find_map(|(declaration, script)| {
            Some(format!("{}{script}", path.strip_suffix(declaration)?))
        });
        let built = built.as_deref().unwrap_or(path);
        self.file(built).or_else(|| {
            // A bundler writes `.mjs` from `.ts`, and `a.vue.js` from `a.vue`.
            let mut endings = SOURCES.iter();
            let stem = endings.find_map(|(ending, _)| built.strip_suffix(ending))?;
            self.file(stem)
        })
    }

    /// Whether a name that leads to no file is a package from outside, or one of Node's modules.
    fn is_outside(&self, around: &Surroundings<'_>, name: &str) -> bool {
        if name.starts_with("node:") {
            return true;
        }
        let Some((package, _)) = split_package(name) else {
            return false;
        };
        let types = match package.strip_prefix('@') {
            Some(scoped) => format!("@types/{}", scoped.replacen('/', "__", 1)),
            None => format!("@types/{package}"),
        };
        let origins: Vec<Origin> = around
            .packages
            .iter()
            .flat_map(|position| {
                let declared = &self.packages[*position].dependencies;
                [declared.get(package), declared.get(&types)]
            })
            .flatten()
            .copied()
            .collect();
        // One that is meant to be here and isn't is a gap, whatever else declares it.
        let is_local = origins.iter().any(|origin| *origin != Origin::Outside);
        let is_declared = !origins.is_empty() && !self.packages_named.contains_key(package);
        !is_local && (NODE_MODULES.contains(&name) || is_declared)
    }
}

impl LocalPackage<'_> {
    /// Whether the package's `workspaces` name this folder.
    fn has_member(&self, folder: &str) -> bool {
        let Some(rest) = inside(folder, self.folder) else {
            return false;
        };
        let names = |pattern: &str| {
            join("", pattern).is_some_and(|pattern| Glob::new(&pattern).matches(rest))
        };
        let (mut is_named, mut is_left_out) = (false, false);
        for pattern in &self.workspaces {
            match pattern.strip_prefix('!') {
                Some(pattern) => is_left_out |= names(pattern),
                None => is_named |= names(pattern),
            }
        }
        is_named && !is_left_out
    }
}

impl Surroundings<'_> {
    /// The first config that includes a file, or the root's own when none does.
    fn config_of(&self, path: &str) -> Option<&Settings> {
        let mut configs = self.configs.iter();
        let including = configs.find(|config| config.includes(path));
        including.or_else(|| self.configs.first()).map(Rc::as_ref)
    }
}

impl Settings {
    fn includes(&self, path: &str) -> bool {
        self.files.contains(path)
            || self.include.iter().any(|glob| glob.matches(path))
                && !self.exclude.iter().any(|glob| glob.matches(path))
    }
}

/// The first config of a chain that sets something, with the folder it's in.
fn first_set<'c, T>(
    chain: &[(&'c str, &'c Config)],
    setting: impl Fn(&'c Config) -> &'c Option<T>,
) -> Option<(&'c str, &'c T)> {
    let mut configs = chain.iter();
    configs.find_map(|(folder, config)| Some((*folder, setting(config).as_ref()?)))
}

pub fn is_json(name: &str) -> bool {
    let ending = name.rsplit_once('.').map(|(_, ending)| ending);
    ending.is_some_and(|ending| ending.eq_ignore_ascii_case(JSON))
}

/// Where a config's build writes, from the config and what it extends.
fn outputs(chain: &[(&str, &Config)], applies_in: &str) -> Outputs {
    let folder = |setting: fn(&Config) -> &Option<String>| {
        first_set(chain, setting).and_then(|setting| place(applies_in, setting))
    };
    let folders = [
        folder(|config| &config.out_dir),
        folder(|config| &config.declaration_dir),
    ];
    Outputs {
        folders: folders.into_iter().flatten().collect(),
        root: folder(|config| &config.root_dir),
    }
}

/// The path that a setting names, from the folder of the file that sets it. `applies_in` is the
/// folder of the config in use.
fn place(applies_in: &str, (folder, value): (&str, &String)) -> Option<String> {
    match value.strip_prefix(CONFIG_FOLDER) {
        Some(rest) => join(applies_in, rest.trim_start_matches('/')),
        None => join(folder, value),
    }
}

/// The name in `exports` of what follows a package's name.
fn entry_of(rest: &str) -> String {
    if rest.is_empty() {
        ".".to_owned()
    } else {
        format!("./{rest}")
    }
}

/// The targets of an entry in `exports` or `imports`, with each `*` filled.
fn targets_of(entries: &Patterns<Vec<String>>, name: &str) -> Option<impl Iterator<Item = String>> {
    let (targets, taken) = entries.find(name)?;
    let targets = targets.iter();
    Some(targets.filter_map(move |target| filled(target, usize::MAX, taken)))
}

/// A target with its first `*`s filled with what the name's took. A target can hold thousands, so
/// one too long to be a path is never built.
fn filled(target: &str, most: usize, taken: &str) -> Option<String> {
    let is_short = |length: &usize| *length <= LONGEST_TARGET;
    Some(target.len()).filter(is_short)?;
    let stars = target.matches('*').take(most).count();
    Some(target.len() - stars + stars * taken.len()).filter(is_short)?;
    Some(target.replacen('*', taken, most))
}

fn is_relative(name: &str) -> bool {
    matches!(name, "." | "..") || name.starts_with("./") || name.starts_with("../")
}

/// The name of a package and the path inside of it, or nothing for a name no package has.
fn split_package(name: &str) -> Option<(&str, &str)> {
    if name.starts_with(['.', '/', '#']) {
        return None;
    }
    let scope = if name.starts_with('@') {
        name.find('/')? + 1
    } else {
        0
    };
    let end = name[scope..].find('/').map(|end| scope + end);
    Some(end.map_or((name, ""), |end| (&name[..end], &name[end + 1..])))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fills_no_target_past_the_longest_path() {
        assert_eq!(filled("./*/*", 1, "a").as_deref(), Some("./a/*"));
        assert_eq!(filled("./*/*", usize::MAX, "").as_deref(), Some(".//"));
        let (half, whole) = ("a".repeat(LONGEST_TARGET / 2), "a".repeat(LONGEST_TARGET));
        assert_eq!(filled("**", 2, &half).as_deref(), Some(whole.as_str()));
        assert_eq!(filled("**b", 2, &half), None);
        assert_eq!(filled(&format!("{whole}*"), 1, ""), None);
    }
}
