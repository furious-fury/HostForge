// Package compose reads a Docker Compose file and says what HostForge runs for
// it. It accepts only what is safe next to other apps on one server.
package compose

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/compose-spec/compose-go/v2/dotenv"
	"github.com/compose-spec/compose-go/v2/loader"
	"github.com/compose-spec/compose-go/v2/template"
	"github.com/compose-spec/compose-go/v2/types"
	"github.com/distribution/reference"
	"go.yaml.in/yaml/v4"
)

// FileNames are the names that Docker Compose looks for, best first.
var FileNames = []string{"compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"}

// MaxFileBytes is the largest Compose file or env file that HostForge reads.
const MaxFileBytes = 1 << 20

// App is what one Compose file runs.
type App struct {
	// Parts are in the order in which they start.
	Parts []Part
	// Needs are the variables that the file asks for and that have no value.
	Needs []string
}

// Part is one service of the Compose file.
type Part struct {
	Name  string
	Image string
	// Build is set when the part comes from the code.
	Build *Build
	// A nil Command or Entrypoint leaves the choice to the image.
	Command, Entrypoint []string
	Env                 map[string]string
	WorkingDir, User    string
	Mounts              []Mount
	Tmpfs               []string
	Ports               []int
	Aliases             []string
	DependsOn           []Dependency
	Health              *Health
	// Restart is "", "no", "on-failure", "on-failure:N", "always" or
	// "unless-stopped". Empty means that the file does not say it.
	Restart string
	// Awaited is a part that another one waits for until it ends, such as a
	// migration.
	Awaited     bool
	Init, TTY   bool
	ReadOnly    bool
	ShmBytes    int64
	StopSignal  string
	StopSeconds int
	// DropCapabilities are without the "CAP_" in front.
	DropCapabilities []string
}

type Build struct {
	// Context and Dockerfile are folders and files of the repository.
	Context, Dockerfile string
	Target              string
	Args                map[string]string
}

// Mount keeps a folder. Without a Volume, the files go with the container.
type Mount struct {
	Volume, Path string
	ReadOnly     bool
}

type Dependency struct {
	Part string
	// Condition is one of the constants below.
	Condition string
	Required  bool
}

const (
	Started  = types.ServiceConditionStarted
	Healthy  = types.ServiceConditionHealthy
	Finished = types.ServiceConditionCompletedSuccessfully
)

type Health struct {
	Test                                          []string
	Interval, Timeout, StartPeriod, StartInterval time.Duration
	Retries                                       int
}

// Problem is one reason why HostForge does not run a file.
type Problem struct {
	Line    int    `json:"line,omitempty"`
	Part    string `json:"part,omitempty"`
	Message string `json:"message"`
}

// Problems is the error for a file that HostForge does not run.
type Problems []Problem

func (p Problems) Error() string {
	lines := make([]string, len(p))
	for i, problem := range p {
		if problem.Line > 0 {
			lines[i] = fmt.Sprintf("line %d: ", problem.Line)
		}
		if problem.Part != "" {
			lines[i] += problem.Part + ": "
		}
		lines[i] += problem.Message
	}
	return strings.Join(lines, "\n")
}

type Options struct {
	// Vars fill in ${NAME}.
	Vars map[string]string
	// ReadFile reads a file of the repository. The path is relative to the
	// folder that the name of the Compose file is relative to.
	ReadFile func(name string) ([]byte, error)
	// Preview accepts variables without a value, and does not read env files.
	Preview bool
}

// Load reads a Compose file. The error is Problems when the file is the reason.
func Load(ctx context.Context, name string, content []byte, options Options) (App, error) {
	var root yaml.Node
	if err := yaml.Unmarshal(content, &root); err != nil {
		return App{}, Problems{{Message: "This file is not valid YAML. " + plain(err)}}
	}
	lines := lineFinder{&root}
	// These two read other files, also from outside the repository.
	if line := lines.of("include"); line > 0 {
		return App{}, Problems{{Line: line, Message: notYet("include")}}
	}
	if problems := lines.extendsFiles(); len(problems) > 0 {
		return App{}, problems
	}

	folder := path.Dir(path.Clean(name))
	vars := map[string]string{}
	if options.ReadFile != nil {
		file, err := readEnvFile(options.ReadFile, path.Join(folder, ".env"), options.Vars)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return App{}, err
		}
		maps.Copy(vars, file)
	}
	maps.Copy(vars, options.Vars)
	needs := missing(&root, vars)
	if options.Preview {
		vars = maps.Clone(vars)
		for _, name := range needs {
			vars[name] = "0"
		}
	}

	project, err := loader.LoadWithContext(ctx, types.ConfigDetails{
		WorkingDir:  "/repository",
		ConfigFiles: []types.ConfigFile{{Filename: name, Content: content}},
		Environment: vars,
	}, func(o *loader.Options) {
		o.SetProjectName("app", true)
		o.SkipResolveEnvironment = true
		o.SkipResolveLabels = true
		o.ResolvePaths = false
		o.ResourceLoaders = nil
	})
	if err != nil {
		if ctx.Err() != nil {
			return App{}, ctx.Err()
		}
		return App{}, Problems{{Message: plain(err)}}
	}

	reader := reader{project: project, lines: lines, folder: folder, vars: vars, options: options}
	app := App{Needs: needs}
	for _, name := range slices.Sorted(maps.Keys(project.Services)) {
		part, err := reader.part(project.Services[name])
		if err != nil {
			return App{}, err
		}
		app.Parts = append(app.Parts, part)
	}
	if len(app.Parts) == 0 && len(reader.problems) == 0 {
		reader.problems = Problems{{Message: "This file has no services to run."}}
	}
	if len(reader.problems) > 0 {
		slices.SortStableFunc(reader.problems, func(a, b Problem) int { return a.Line - b.Line })
		return App{}, reader.problems
	}
	if app.Parts, err = startOrder(app.Parts); err != nil {
		return App{}, Problems{{Message: plain(err)}}
	}
	return app, nil
}

// Part returns the part with this name.
func (a App) Part(name string) (Part, bool) {
	i := slices.IndexFunc(a.Parts, func(part Part) bool { return part.Name == name })
	if i < 0 {
		return Part{}, false
	}
	return a.Parts[i], true
}

// Suggest says which part most likely wants the address, and on which port.
func (a App) Suggest() (part string, port int) {
	score := func(p Part) int {
		switch {
		case p.Awaited || p.Restart == types.RestartPolicyNo:
			return 0
		case len(p.Ports) > 0 && p.Build != nil:
			return 4
		case len(p.Ports) > 0:
			return 3
		case p.Build != nil:
			return 2
		default:
			return 1
		}
	}
	best := 0
	for _, p := range a.Parts {
		if s := score(p); s > best {
			best, part, port = s, p.Name, 0
			if len(p.Ports) > 0 {
				port = p.Ports[0]
			}
		}
	}
	return part, port
}

type reader struct {
	project  *types.Project
	lines    lineFinder
	folder   string
	vars     map[string]string
	options  Options
	problems Problems
}

func (r *reader) refuse(part, message string, keys ...string) {
	r.problems = append(r.problems, Problem{Line: r.lines.of(append([]string{"services", part}, keys...)...), Part: part, Message: message})
}

func (r *reader) part(s types.ServiceConfig) (Part, error) {
	part := Part{
		Name: s.Name, Image: s.Image, Command: s.Command, Entrypoint: s.Entrypoint, WorkingDir: s.WorkingDir, User: s.User,
		Tmpfs: s.Tmpfs, Init: s.Init != nil && *s.Init, TTY: s.Tty, ReadOnly: s.ReadOnly, ShmBytes: int64(s.ShmSize), Restart: s.Restart, StopSignal: s.StopSignal,
	}
	if len(s.Name) > 63 {
		r.refuse(s.Name, "This name is too long. Use 63 characters or fewer.")
	}
	r.checkKeys(s)
	if s.StopGracePeriod != nil {
		part.StopSeconds = int(time.Duration(*s.StopGracePeriod).Seconds())
	}
	for _, name := range s.CapDrop {
		part.DropCapabilities = append(part.DropCapabilities, strings.TrimPrefix(strings.ToUpper(name), "CAP_"))
	}
	if s.GetScale() > 1 {
		key := []string{"scale"}
		if s.Scale == nil || r.lines.of("services", s.Name, "scale") == 0 {
			key = []string{"deploy", "replicas"}
		}
		r.refuse(s.Name, "HostForge runs one copy of each part.", key...)
	}
	if s.ContainerName != "" {
		part.Aliases = append(part.Aliases, s.ContainerName)
	}
	for _, network := range s.Networks {
		if network != nil {
			part.Aliases = append(part.Aliases, network.Aliases...)
		}
	}
	slices.Sort(part.Aliases)
	for _, link := range s.Links {
		if strings.Contains(link, ":") {
			r.refuse(s.Name, `A link with a second name does not work here. Use the name of the part.`, "links")
		}
	}
	r.build(s, &part)
	r.mounts(s, &part)
	r.ports(s, &part)
	for name, dependency := range s.DependsOn {
		part.DependsOn = append(part.DependsOn, Dependency{Part: name, Condition: dependency.Condition, Required: dependency.Required})
		if dependency.Condition == Healthy {
			if other := r.project.Services[name]; other.HealthCheck != nil && other.HealthCheck.Disable {
				r.refuse(s.Name, fmt.Sprintf("It waits until %q is healthy, but %q has no health check.", name, name), "depends_on")
			}
		}
	}
	slices.SortFunc(part.DependsOn, func(a, b Dependency) int { return strings.Compare(a.Part, b.Part) })
	for _, other := range r.project.Services {
		if other.DependsOn[s.Name].Condition == Finished {
			part.Awaited = true
		}
	}
	part.Health = health(s.HealthCheck)

	env, err := r.environment(s, part.Build != nil)
	part.Env = env
	return part, err
}

// checkKeys looks at the keys that a part has after the parser added what comes
// from anchors and "extends".
func (r *reader) checkKeys(s types.ServiceConfig) {
	if s.Provider != nil {
		r.refuse(s.Name, notYet("provider"), "provider")
	}
	encoded, err := yaml.Marshal(s)
	var keys map[string]any
	if err == nil {
		err = yaml.Unmarshal(encoded, &keys)
	}
	if err != nil {
		r.refuse(s.Name, plain(err))
		return
	}
	for _, key := range slices.Sorted(maps.Keys(keys)) {
		switch {
		case key == "provider" || strings.HasPrefix(key, "x-") || slices.Contains(usedKeys, key) || slices.Contains(ignoredKeys, key):
		case slices.Contains(controlKeys, key):
			r.refuse(s.Name, fmt.Sprintf("%q gives this part control of the server. Remove it.", key), key)
		default:
			r.refuse(s.Name, notYet(key), key)
		}
	}
}

var (
	usedKeys = []string{
		"image", "build", "command", "entrypoint", "environment", "env_file", "working_dir", "user", "volumes", "tmpfs", "ports", "expose",
		"depends_on", "healthcheck", "restart", "init", "tty", "read_only", "shm_size", "stop_signal", "stop_grace_period", "cap_drop",
		"scale", "deploy", "container_name", "networks", "links",
	}
	// HostForge has its own answer for these, or they change nothing here.
	ignoredKeys = []string{
		"annotations", "attach", "cpu_count", "cpu_percent", "cpu_period", "cpu_quota", "cpu_shares", "cpus", "develop", "hostname", "labels",
		"logging", "mem_limit", "mem_reservation", "memswap_limit", "mem_swappiness", "pids_limit", "platform", "profiles", "pull_policy",
		"stdin_open",
	}
	controlKeys = []string{
		"cap_add", "cgroup", "cgroup_parent", "credential_spec", "device_cgroup_rules", "devices", "ipc", "network_mode", "oom_kill_disable",
		"oom_score_adj", "pid", "privileged", "runtime", "security_opt", "sysctls", "use_api_socket", "userns_mode", "uts",
	}
)

func (r *reader) build(s types.ServiceConfig, part *Part) {
	b := s.Build
	if b == nil {
		if s.Image == "" {
			r.refuse(s.Name, `It needs "image" or "build".`)
		} else if ownImage(s.Image) {
			r.refuse(s.Name, fmt.Sprintf("%q is a name for the images that HostForge builds. Another app may own it. Use \"build\" for your own code.", s.Image), "image")
		}
		return
	}
	part.Image = ""
	refuse := func(message, key string) { r.refuse(s.Name, message, "build", key) }
	if b.DockerfileInline != "" {
		refuse(notYet("dockerfile_inline"), "dockerfile_inline")
	}
	if len(b.AdditionalContexts) > 0 {
		refuse(notYet("additional_contexts"), "additional_contexts")
	}
	if len(b.Secrets) > 0 {
		refuse(notYet("secrets"), "secrets")
	}
	if len(b.SSH) > 0 {
		refuse(notYet("ssh"), "ssh")
	}
	if b.Privileged || len(b.Entitlements) > 0 || b.Network == "host" {
		refuse("This build asks for control of the server. Remove it.", "privileged")
	}
	context, ok := r.inRepository(b.Context)
	if !ok {
		refuse("The build must use a folder of this repository.", "context")
		return
	}
	dockerfile := b.Dockerfile
	if dockerfile == "" {
		dockerfile = "Dockerfile"
	}
	file := path.Join(context, dockerfile)
	if path.IsAbs(dockerfile) || !fs.ValidPath(file) {
		refuse("The Dockerfile must be in this repository.", "dockerfile")
		return
	}
	part.Build = &Build{Context: context, Dockerfile: file, Target: b.Target, Args: map[string]string{}}
	for key, value := range b.Args {
		if value != nil {
			part.Build.Args[key] = *value
		} else if value, ok := r.vars[key]; ok {
			part.Build.Args[key] = value
		}
	}
}

// ownImage says whether an image has a name that HostForge gives to the apps it
// builds. Those images are only on this server, and each belongs to one app.
func ownImage(image string) bool {
	named, err := reference.ParseNormalizedNamed(image)
	return err == nil && strings.HasPrefix(reference.FamiliarName(named), "hostforge/")
}

// inRepository makes a path from the Compose file relative to the repository.
func (r *reader) inRepository(value string) (string, bool) {
	if path.IsAbs(value) || strings.Contains(value, "://") || strings.Contains(value, `\`) || strings.HasPrefix(value, "git@") || strings.HasPrefix(value, "~") {
		return "", false
	}
	full := path.Join(r.folder, value)
	return full, fs.ValidPath(full)
}

func (r *reader) mounts(s types.ServiceConfig, part *Part) {
	for i, volume := range s.Volumes {
		index := strconv.Itoa(i)
		refuse := func(message string) { r.refuse(s.Name, message, "volumes", index) }
		if volume.Type != types.VolumeTypeTmpfs && (!path.IsAbs(volume.Target) || path.Clean(volume.Target) == "/") {
			refuse("A volume needs a full path in the container, such as /data.")
			continue
		}
		switch volume.Type {
		case types.VolumeTypeTmpfs:
			part.Tmpfs = append(part.Tmpfs, volume.Target)
		case types.VolumeTypeBind:
			refuse(fmt.Sprintf("%q is a folder of the server. Use a named volume, or copy the files in a Dockerfile.", volume.Source))
		case types.VolumeTypeVolume:
			if volume.Source != "" {
				declared := r.project.Volumes[volume.Source]
				if bool(declared.External) || declared.Driver != "" && declared.Driver != "local" || len(declared.DriverOpts) > 0 {
					r.problems = append(r.problems, Problem{Line: r.lines.of("volumes", volume.Source), Part: s.Name, Message: fmt.Sprintf("Volume %q has its own driver or is made outside this file. Use a plain named volume.", volume.Source)})
					continue
				}
			}
			if volume.Volume != nil && volume.Volume.Subpath != "" {
				refuse(notYet("subpath"))
				continue
			}
			part.Mounts = append(part.Mounts, Mount{Volume: volume.Source, Path: path.Clean(volume.Target), ReadOnly: volume.ReadOnly})
		default:
			refuse(notYet(volume.Type))
		}
	}
}

func (r *reader) ports(s types.ServiceConfig, part *Part) {
	add := func(port int) {
		if port > 0 && port < 65536 && !slices.Contains(part.Ports, port) {
			part.Ports = append(part.Ports, port)
		}
	}
	for _, port := range s.Ports {
		if port.Protocol == "" || port.Protocol == "tcp" {
			add(int(port.Target))
		}
	}
	for _, exposed := range s.Expose {
		if port, err := strconv.Atoi(strings.TrimSuffix(exposed, "/tcp")); err == nil {
			add(port)
		}
	}
}

// environment returns the variables of a part. A part from the code also gets
// the variables of the app, and so does one whose env file is not in the
// repository: that file is the .env that people keep out of Git.
func (r *reader) environment(s types.ServiceConfig, fromCode bool) (map[string]string, error) {
	env := map[string]string{}
	if fromCode {
		maps.Copy(env, r.options.Vars)
	}
	for _, file := range s.EnvFiles {
		name, ok := r.inRepository(file.Path)
		if !ok {
			r.refuse(s.Name, fmt.Sprintf("Env file %q is not in this repository.", file.Path), "env_file")
			continue
		}
		if r.options.Preview {
			continue
		}
		values, err := readEnvFile(r.options.ReadFile, name, r.vars)
		if errors.Is(err, fs.ErrNotExist) {
			values, err = r.options.Vars, nil
		}
		if err != nil {
			r.refuse(s.Name, fmt.Sprintf("Env file %q cannot be read. %s", file.Path, plain(err)), "env_file")
			continue
		}
		maps.Copy(env, values)
	}
	for key, value := range s.Environment {
		if value != nil {
			env[key] = *value
		} else if value, ok := r.vars[key]; ok {
			env[key] = value
		}
	}
	return env, nil
}

func readEnvFile(read func(string) ([]byte, error), name string, vars map[string]string) (map[string]string, error) {
	if read == nil {
		return nil, fs.ErrNotExist
	}
	content, err := read(name)
	if err != nil {
		return nil, err
	}
	return dotenv.ParseWithLookup(bytes.NewReader(content), func(key string) (string, bool) {
		value, ok := vars[key]
		return value, ok
	})
}

func health(check *types.HealthCheckConfig) *Health {
	if check == nil {
		return nil
	}
	if check.Disable {
		return &Health{Test: []string{"NONE"}}
	}
	seconds := func(d *types.Duration) time.Duration {
		if d == nil {
			return 0
		}
		return time.Duration(*d)
	}
	out := &Health{Test: check.Test, Interval: seconds(check.Interval), Timeout: seconds(check.Timeout), StartPeriod: seconds(check.StartPeriod), StartInterval: seconds(check.StartInterval)}
	if check.Retries != nil {
		out.Retries = int(min(*check.Retries, 1000))
	}
	return out
}

// startOrder puts each part after the parts that it depends on.
func startOrder(parts []Part) ([]Part, error) {
	var ordered []Part
	done := map[string]bool{}
	for len(ordered) < len(parts) {
		before := len(ordered)
		for _, part := range parts {
			waits := slices.ContainsFunc(part.DependsOn, func(d Dependency) bool {
				return !done[d.Part] && slices.ContainsFunc(parts, func(p Part) bool { return p.Name == d.Part })
			})
			if !done[part.Name] && !waits {
				done[part.Name] = true
				ordered = append(ordered, part)
			}
		}
		if len(ordered) == before {
			return nil, errors.New("The parts wait for each other, so none can start first. Check depends_on.")
		}
	}
	return ordered, nil
}

// missing finds the variables without a value that the file needs.
func missing(root *yaml.Node, vars map[string]string) []string {
	names := map[string]bool{}
	var walk func(*yaml.Node)
	walk = func(node *yaml.Node) {
		if node.Kind == yaml.ScalarNode && strings.Contains(node.Value, "$") {
			for name, variable := range template.ExtractVariables(map[string]any{"v": node.Value}, nil) {
				if _, ok := vars[name]; !ok && variable.DefaultValue == "" && variable.PresenceValue == "" && !hasEmptyDefault(node.Value, name) {
					names[name] = true
				}
			}
		}
		for _, child := range node.Content {
			walk(child)
		}
	}
	walk(root)
	return slices.Sorted(maps.Keys(names))
}

// hasEmptyDefault finds ${NAME:-}: its author knows that it can be empty.
func hasEmptyDefault(value, name string) bool {
	return regexp.MustCompile(`\$\{` + regexp.QuoteMeta(name) + `:?[-+]`).MatchString(value)
}

func notYet(key string) string {
	return fmt.Sprintf("HostForge does not support %q yet.", key)
}

// plain makes one line of an error, without the names that only the parser
// knows.
func plain(err error) string {
	message := strings.Join(strings.Fields(err.Error()), " ")
	return strings.ReplaceAll(message, "/repository/", "")
}

// lineFinder says on which line a key of the file is.
type lineFinder struct{ root *yaml.Node }

// of returns the line of the deepest key that exists, or 0 when not even the
// first one does.
func (f lineFinder) of(keys ...string) int {
	node, line := f.root, 0
	if node.Kind == yaml.DocumentNode && len(node.Content) > 0 {
		node = node.Content[0]
	}
	for _, key := range keys {
		for node.Kind == yaml.AliasNode {
			node = node.Alias
		}
		next, at := child(node, key)
		if next == nil {
			break
		}
		node, line = next, at
	}
	return line
}

func child(node *yaml.Node, key string) (*yaml.Node, int) {
	switch node.Kind {
	case yaml.MappingNode:
		for i := 0; i+1 < len(node.Content); i += 2 {
			if node.Content[i].Value == key {
				return node.Content[i+1], node.Content[i].Line
			}
		}
	case yaml.SequenceNode:
		if i, err := strconv.Atoi(key); err == nil && i < len(node.Content) {
			return node.Content[i], node.Content[i].Line
		}
	}
	return nil, 0
}

// extendsFiles finds "extends" with a file. HostForge reads one file only.
func (f lineFinder) extendsFiles() Problems {
	var problems Problems
	var walk func(node *yaml.Node, depth int)
	walk = func(node *yaml.Node, depth int) {
		if depth > 50 {
			return
		}
		if node.Kind == yaml.MappingNode {
			if extends, _ := child(node, "extends"); extends != nil {
				for extends.Kind == yaml.AliasNode {
					extends = extends.Alias
				}
				if file, line := child(extends, "file"); file != nil {
					problems = append(problems, Problem{Line: line, Message: `"extends" can only use a part of this same file.`})
				}
			}
		}
		for _, next := range node.Content {
			walk(next, depth+1)
		}
	}
	walk(f.root, 0)
	return problems
}
