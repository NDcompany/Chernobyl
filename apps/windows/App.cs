// CHERNOBYL for Windows (ADR-023): installs itself, runs the companion (and an optional ngrok
// tunnel) and keeps them running, and shows the code a phone scans. C# 5 on the .NET Framework
// that ships with Windows, built with the compiler that ships with Windows: no packages.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Management;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;
using WF = System.Windows.Forms;

[assembly: TargetFramework(".NETFramework,Version=v4.8", FrameworkDisplayName = ".NET Framework 4.8")]
[assembly: AssemblyTitle("CHERNOBYL")]
[assembly: AssemblyProduct("CHERNOBYL")]
[assembly: AssemblyCompany("N&D Co.")]

/// <summary>Where things live. CHERNOBYL_APP_TEST=folder moves everything there and leaves
/// Windows alone (no autostart, shortcut, user variable or uninstall entry).</summary>
static class Env {
  public static readonly string Test = Environment.GetEnvironmentVariable("CHERNOBYL_APP_TEST");
  public static readonly bool IsTest = !string.IsNullOrEmpty(Test);
  public static readonly string Bin = IsTest ? Path.Combine(Test, "bin") : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "CHERNOBYL");
  public static readonly string Data = IsTest ? Path.Combine(Test, "data") : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "CHERNOBYL");
  public static readonly string Profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
  public static readonly string AppExe = Path.Combine(Bin, "CHERNOBYL.exe");
  public static readonly string Companion = Path.Combine(Bin, "chernobyl-companion.exe");
  public static readonly string Link = Path.Combine(Bin, "chernobyl-link.exe");
  public static readonly string LinkData = Path.Combine(Data, "link");
  public static readonly string Config = Path.Combine(Data, "companion.json");
  public static readonly string Me = Path.Combine(Data, "profile.json");
  public static readonly string AppSettings = Path.Combine(Data, "app.json");
  public static readonly string Shortcut = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "CHERNOBYL.lnk");
  public const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
  public const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CHERNOBYL";
  public static string Version { get { var v = Assembly.GetExecutingAssembly().GetName().Version; return v.Major + "." + v.Minor + "." + v.Build; } }

  static string token;
  /// <summary>The access token: the same user variable scripts/setup-windows.ps1 uses, so phones
  /// paired before stay paired. Never written to a file, shown or logged.</summary>
  public static string Token() {
    if (token != null) return token;
    var t = IsTest ? Environment.GetEnvironmentVariable("CHERNOBYL_APP_TEST_KEY") : Environment.GetEnvironmentVariable("HOST_TOKEN", EnvironmentVariableTarget.User);
    if (string.IsNullOrEmpty(t) || t.Length < 32) {
      var b = new byte[24];
      using (var r = RandomNumberGenerator.Create()) r.GetBytes(b);
      t = string.Concat(b.Select(x => x.ToString("x2")));
      if (!IsTest) Environment.SetEnvironmentVariable("HOST_TOKEN", t, EnvironmentVariableTarget.User);
    }
    return token = t;
  }

  public static void Log(string line) {
    try {
      Directory.CreateDirectory(Data);
      var p = Path.Combine(Data, "app.log");
      if (File.Exists(p) && new FileInfo(p).Length > 512 * 1024) File.Delete(p);
      File.AppendAllText(p, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + line + "\r\n");
    } catch (IOException) { } catch (UnauthorizedAccessException) { }
  }
}

/// <summary>What the person chose. app.json is the source; companion.json is written from it.</summary>
class Choices {
  public List<string> Folders = new List<string>();
  public bool Claude = true, Codex = true, Antigravity = true;
  /// <summary>The other agents that are on, by their type in companion.json (acp_agents.rs). None is
  /// switched on by an update; a first setup ticks every agent it finds.</summary>
  public List<string> Others = new List<string>();
  public static readonly string[][] More = { new[] { "hermes", "Hermes" }, new[] { "goose", "Goose" }, new[] { "copilot", "Copilot" }, new[] { "crush", "Crush" } };
  public bool KeepAwake = true, Autostart = true, Approvals;
  public bool Onion;
  public string Ngrok = "";
  public string NgrokExe = "";

  static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
  public static bool Exists { get { return File.Exists(Env.AppSettings); } }

  public static Choices Load() {
    if (Exists) {
      try { return Json.Deserialize<Choices>(File.ReadAllText(Env.AppSettings)) ?? new Choices(); }
      catch (Exception e) { Env.Log("app.json unreadable, starting from companion.json: " + e.Message); }
    }
    return Import();
  }

  /// <summary>First start on a PC that was set up with scripts/setup-windows.ps1.</summary>
  static Choices Import() {
    var c = new Choices();
    var cfg = ReadConfig();
    foreach (var a in Adapters(cfg)) {
      var kind = a.ContainsKey("type") ? a["type"] as string : null;
      var on = !a.ContainsKey("enabled") || Equals(a["enabled"], true);
      if (kind == "claude") c.Claude = on; else if (kind == "codex") c.Codex = on; else if (kind == "antigravity") c.Antigravity = on;
      else if (More.Any(m => m[0] == kind)) { if (on) c.Others.Add(kind); } else continue;
      if (a.ContainsKey("workspaces") && a["workspaces"] is IEnumerable)
        foreach (var w in (IEnumerable)a["workspaces"])
          if (w is string && !c.Folders.Contains((string)w, StringComparer.OrdinalIgnoreCase)) c.Folders.Add((string)w);
    }
    var vbs = Path.Combine(Env.Bin, "ngrok-tunnel.vbs");
    if (File.Exists(vbs)) {
      var text = File.ReadAllText(vbs);
      var url = Regex.Match(text, @"--url (?:https://)?([a-z0-9.-]+)");
      var exe = Regex.Match(text, "\"([A-Za-z]:[^\"]*ngrok[^\"]*\\.exe)\"", RegexOptions.IgnoreCase);
      if (url.Success) c.Ngrok = url.Groups[1].Value;
      if (exe.Success) c.NgrokExe = exe.Groups[1].Value;
    }
    var claude = Path.Combine(Env.Profile, ".claude", "settings.json");
    try { c.Approvals = !Env.IsTest && File.Exists(claude) && File.ReadAllText(claude).Contains("--hook permission-request"); } catch (IOException) { }
    return c;
  }

  public void Save() {
    Directory.CreateDirectory(Env.Data);
    WriteFile(Env.AppSettings, Json.Serialize(this));
    WriteFile(Env.Config, Json.Serialize(ToConfig(ReadConfig())));
  }

  static void WriteFile(string path, string text) {
    var tmp = path + ".tmp";
    File.WriteAllText(tmp, text, new UTF8Encoding(false));
    if (File.Exists(path)) File.Replace(tmp, path, path + ".bak"); else File.Move(tmp, path);
  }

  public static Dictionary<string, object> ReadConfig() {
    try { if (File.Exists(Env.Config)) return Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(Env.Config)) ?? new Dictionary<string, object>(); }
    catch (Exception e) { Env.Log("companion.json unreadable: " + e.Message); }
    return new Dictionary<string, object>();
  }

  static List<Dictionary<string, object>> Adapters(Dictionary<string, object> cfg) {
    return cfg.ContainsKey("adapters") && cfg["adapters"] is IEnumerable ? ((IEnumerable)cfg["adapters"]).OfType<Dictionary<string, object>>().ToList() : new List<Dictionary<string, object>>();
  }

  /// <summary>companion.json with these choices in it. Everything else in the old file stays
  /// (ports, an OpenCode server, a chosen model). Folders that are gone are left out, because the
  /// companion refuses to start over one.</summary>
  public Dictionary<string, object> ToConfig(Dictionary<string, object> old) {
    var cfg = new Dictionary<string, object>(old);
    string why;
    var folders = Folders.Where(f => Usable(f, out why)).ToArray();
    var adapters = Adapters(old);
    foreach (var a in adapters) if (Equals(a.ContainsKey("type") ? a["type"] : null, "mock")) a["enabled"] = false;
    Action<string, bool> set = (kind, on) => {
      var a = adapters.FirstOrDefault(x => x.ContainsKey("type") && Equals(x["type"], kind));
      if (a == null && !on && More.Any(m => m[0] == kind)) return;
      if (a == null) { a = new Dictionary<string, object> { { "id", (kind == "antigravity" ? "agy" : kind) + "-1" }, { "type", kind } }; adapters.Add(a); }
      a["enabled"] = on && folders.Length > 0;
      a["workspaces"] = folders;
    };
    set("claude", Claude); set("codex", Codex); set("antigravity", Antigravity);
    foreach (var m in More) set(m[0], Others.Contains(m[0]));
    cfg["version"] = 1;
    if (!cfg.ContainsKey("name")) cfg["name"] = Environment.MachineName;
    if (!cfg.ContainsKey("dataDir")) cfg["dataDir"] = Env.Data;
    cfg["adapters"] = adapters;
    if (!cfg.ContainsKey("retention")) cfg["retention"] = new Dictionary<string, object> { { "events", 5000 }, { "eventsMaxAgeMs", 604800000 } };
    if (!cfg.ContainsKey("diagnostics")) cfg["diagnostics"] = new Dictionary<string, object> { { "port", 9487 } };
    if (!cfg.ContainsKey("probeIntervalMs")) cfg["probeIntervalMs"] = 15000;
    var server = new Dictionary<string, object> { { "port", Port(old, "server", 8787) }, { "bind", "0.0.0.0" }, { "requireE2e", true } };
    cfg["server"] = server;
    return cfg;
  }

  public static int Port(Dictionary<string, object> cfg, string section, int fallback) {
    var s = cfg.ContainsKey(section) ? cfg[section] as Dictionary<string, object> : null;
    return s != null && s.ContainsKey("port") && s["port"] is int ? (int)s["port"] : fallback;
  }

  /// <summary>The companion's own rules (claude_live::validate_workspace), said in plain words.</summary>
  public static bool Usable(string folder, out string why) {
    why = null;
    if (!Path.IsPathRooted(folder) || !Directory.Exists(folder)) { why = "This folder is not there any more."; return false; }
    var full = Slash(Path.GetFullPath(folder));
    if (Path.GetPathRoot(folder).TrimEnd('\\').Length >= full.TrimEnd('\\').Length) { why = "That is a whole drive. Pick a folder inside it."; return false; }
    if (Slash(Env.Profile).StartsWith(full, StringComparison.OrdinalIgnoreCase)) { why = "That is your whole user folder. Pick a project folder inside it."; return false; }
    if (Slash(Env.Data).StartsWith(full, StringComparison.OrdinalIgnoreCase)) { why = "CHERNOBYL keeps its own files in there. Pick another folder."; return false; }
    return true;
  }
  static string Slash(string p) { return p.TrimEnd('\\') + "\\"; }

  /// <summary>"https://My-Name.ngrok-free.app/" to "my-name.ngrok-free.app"; null when it is not an address.</summary>
  public static string CleanAddress(string typed) {
    var t = Regex.Replace((typed ?? "").Trim().ToLowerInvariant(), @"^(https|wss)://", "").TrimEnd('/');
    return t.Length == 0 ? "" : Regex.IsMatch(t, @"^[a-z0-9-]+(\.[a-z0-9-]+)+$") ? t : null;
  }
}

/// <summary>Runs one hidden program and starts it again when it stops.</summary>
class Keeper {
  readonly ProcessStartInfo info;
  readonly object gate = new object();
  readonly Queue<string> tail = new Queue<string>();
  Process proc;
  bool stopping;
  public int QuickExits;
  /// <summary>Gets every line the program writes.</summary>
  public Action<string> Said;

  public Keeper(ProcessStartInfo info, Action<string> said = null) {
    this.info = info; Said = said;
    new Thread(Loop) { IsBackground = true }.Start();
  }

  void Loop() {
    var name = Path.GetFileName(info.FileName);
    while (true) {
      var started = DateTime.UtcNow;
      Process p = null;
      try {
        p = new Process { StartInfo = info };
        p.OutputDataReceived += Keep; p.ErrorDataReceived += Keep;
        lock (gate) { if (stopping) return; p.Start(); proc = p; }
        p.BeginOutputReadLine(); p.BeginErrorReadLine();
        p.WaitForExit();
        Env.Log(name + " ended with code " + p.ExitCode + ": " + LastLine);
      } catch (Exception e) { Keep(e.Message); Env.Log(name + " did not start: " + e.Message); }
      lock (gate) { if (stopping) return; }
      QuickExits = (DateTime.UtcNow - started).TotalSeconds < 20 ? QuickExits + 1 : 0;
      Thread.Sleep(QuickExits < 3 ? 2000 : 15000);
      lock (gate) { if (stopping) return; }
    }
  }

  void Keep(object s, DataReceivedEventArgs e) { if (e.Data != null) Keep(e.Data); }
  void Keep(string line) { if (Said != null) Said(line); lock (tail) { tail.Enqueue(line); while (tail.Count > 20) tail.Dequeue(); } }
  public string LastLine { get { lock (tail) return tail.LastOrDefault(l => l.Trim().Length > 0) ?? ""; } }

  /// <summary>Ends the program; the loop starts it again.</summary>
  public void Restart() {
    lock (gate) try { if (proc != null && !proc.HasExited) proc.Kill(); } catch (InvalidOperationException) { } catch (System.ComponentModel.Win32Exception) { }
  }

  public void Stop() {
    lock (gate) {
      stopping = true;
      try { if (proc != null && !proc.HasExited) { proc.Kill(); proc.WaitForExit(5000); } } catch (InvalidOperationException) { } catch (System.ComponentModel.Win32Exception) { }
    }
  }

  public static ProcessStartInfo Hidden(string exe, string args) {
    var si = new ProcessStartInfo(exe, args) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
    return si;
  }
}

/// <summary>The companion and the optional tunnel, and the questions the window asks them.</summary>
class Service {
  Keeper companion, tunnel, link;
  string onion;
  readonly Timer moved;
  public Choices Choices;

  public Service() {
    // After sleep or on another network the link would keep avoiding good relays for minutes.
    moved = new Timer(_ => { var l = link; if (l != null) l.Restart(); });
    NetworkChange.NetworkAddressChanged += (o, e) => moved.Change(3000, Timeout.Infinite);
  }

  public void Start() {
    Stop();
    Choices.Save();
    Tools.Extract("companion.exe", Env.Companion);
    // every start, not only when the box is ticked: an update may bring a hook the PC does not have yet (ADR-025)
    if (!Env.IsTest && Choices.Approvals) Tools.Ask("--install-hooks");
    companion = new Keeper(Tools.CompanionInfo("--config \"" + Env.Config + "\"" + (Choices.KeepAwake ? " --keep-awake" : "")));
    var ngrok = Tools.FindNgrok(Choices.NgrokExe);
    if (Choices.Ngrok != "" && ngrok != null) tunnel = new Keeper(Keeper.Hidden(ngrok, "http " + ServerPort + " --url " + Choices.Ngrok + " --log=false"));
    if (Choices.Onion) {
      Tools.Extract("link.exe", Env.Link);
      link = new Keeper(Keeper.Hidden(Env.Link, "host \"" + Env.LinkData + "\" " + ServerPort), line => { if (line.StartsWith("ADDRESS ")) onion = line.Substring(8).Trim(); });
    }
  }

  public void Stop() {
    if (companion != null) companion.Stop();
    if (tunnel != null) tunnel.Stop();
    if (link != null) link.Stop();
    companion = tunnel = link = null; onion = null;
    Tools.KillOurs(Choices == null ? "" : Choices.Ngrok);
  }

  public bool Running { get { return companion != null; } }
  public string CompanionTrouble { get { return companion != null && companion.QuickExits >= 2 ? companion.LastLine : null; } }
  public int ServerPort { get { return Choices.Port(Choices.ReadConfig(), "server", 8787); } }
  public int DiagPort { get { return Choices.Port(Choices.ReadConfig(), "diagnostics", 9487); } }

  /// <summary>Phones connected now, or -1 when the companion does not answer.</summary>
  public int Connected() {
    var body = Tools.Get("http://127.0.0.1:" + DiagPort + "/health", 2000).Item2;
    var m = Regex.Match(body ?? "", "\"clients\":(\\d+)");
    return m.Success ? int.Parse(m.Groups[1].Value) : -1;
  }

  /// <summary>401 is the companion's own answer, so the address reaches this PC from the internet.</summary>
  public bool AwayWorks() {
    return onion != null || Choices.Ngrok != "" && Tools.Get("https://" + Choices.Ngrok + "/health", 8000).Item1 == 401;
  }

  public class Phone { public string Id, Name; }
  public List<Phone> Phones() {
    var found = new List<Phone>();
    foreach (Match m in Regex.Matches(Tools.Ask("--devices").Item2, @"^(\S+)  (.*?)  paired_at=(\d+)  active\r?$", RegexOptions.Multiline))
      found.Add(new Phone { Id = m.Groups[1].Value, Name = PhoneName(m.Groups[1].Value, m.Groups[2].Value, long.Parse(m.Groups[3].Value)) });
    return found;
  }

  // an app before 0.5 sends no name of its own, so its date tells two phones apart
  public static string PhoneName(string id, string name, long pairedAt) {
    return name != id ? name : "Phone added " + new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(pairedAt).ToLocalTime().ToString("d MMMM, HH:mm");
  }

  public class Code { public string[] Rows; }
  public Code NewCode() {
    var ends = new List<string>();
    var lan = Tools.LanAddress();
    if (lan != null) ends.Add("ws://" + lan + ":" + ServerPort);
    if (Choices.Ngrok != "") ends.Add("wss://" + Choices.Ngrok);
    // the PC's name on the home network: still right after the router hands out a new address
    if (lan != null && Regex.IsMatch(Environment.MachineName, "^[A-Za-z0-9-]+$")) ends.Add("ws://" + Environment.MachineName.ToLowerInvariant() + ".local:" + ServerPort);
    if (Choices.Onion) {
      for (var i = 0; i < 80 && onion == null; i++) Thread.Sleep(250); // the first start takes a while
      if (onion == null) throw new InvalidOperationException("The connection from anywhere is still starting. Wait a minute and press New code.");
      ends.Add("ws://" + onion); // last: the nearer ways are faster
    }
    if (ends.Count == 0) throw new InvalidOperationException("This PC has no network connection. Connect it to Wi-Fi or a cable and try again.");
    var r = Tools.Ask("--pair --json " + string.Join(" ", ends.Select(e => "--endpoint " + e)));
    if (r.Item1 != 0) { Env.Log("pair failed"); throw new InvalidOperationException("The code could not be made. Wait a few seconds and press New code."); }
    var d = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(r.Item2);
    return new Code { Rows = ((IEnumerable)d["qr"]).Cast<string>().ToArray() };
  }
}

static class Tools {
  /// <summary>Starts the companion's exe with the token in its environment, never on its command line.</summary>
  public static ProcessStartInfo CompanionInfo(string args) {
    var si = Keeper.Hidden(Env.Companion, args);
    si.EnvironmentVariables["HOST_TOKEN"] = Env.Token();
    return si;
  }

  /// <summary>One question to the companion's exe: exit code and output.</summary>
  public static Tuple<int, string> Ask(string args) {
    try {
      using (var p = Process.Start(CompanionInfo("--config \"" + Env.Config + "\" " + args))) {
        var err = p.StandardError.ReadToEndAsync();
        var text = p.StandardOutput.ReadToEnd();
        p.WaitForExit();
        if (p.ExitCode == 0) return Tuple.Create(0, text);
        Env.Log(args.Split(' ')[0] + ": " + err.Result.Trim());
        return Tuple.Create(p.ExitCode, err.Result.Trim());
      }
    } catch (System.ComponentModel.Win32Exception e) { Env.Log("companion: " + e.Message); return Tuple.Create(-1, ""); }
  }

  /// <summary>A name as one quoted word of a command line.</summary>
  public static string AccountName(string typed) { return Regex.Replace(typed, "[\"\\\\\\p{C}]", "").Trim(); }

  public static Tuple<int, string> Get(string url, int timeout) {
    try {
      var q = (HttpWebRequest)WebRequest.Create(url);
      q.Timeout = q.ReadWriteTimeout = timeout; q.UserAgent = "chernobyl-app"; q.KeepAlive = false;
      using (var r = (HttpWebResponse)q.GetResponse()) using (var s = new StreamReader(r.GetResponseStream())) return Tuple.Create((int)r.StatusCode, s.ReadToEnd());
    } catch (WebException e) {
      var r = e.Response as HttpWebResponse;
      return Tuple.Create(r == null ? 0 : (int)r.StatusCode, "");
    } catch (IOException) { return Tuple.Create(0, ""); }
  }

  /// <summary>The IPv4 address other devices on this network reach the PC at.</summary>
  public static string LanAddress() {
    return NetworkInterface.GetAllNetworkInterfaces()
      .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback && n.NetworkInterfaceType != NetworkInterfaceType.Tunnel)
      .Select(n => n.GetIPProperties())
      .Where(p => p.GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any)))
      .SelectMany(p => p.UnicastAddresses).Select(u => u.Address)
      .Where(a => a.AddressFamily == AddressFamily.InterNetwork && !a.ToString().StartsWith("169.254."))
      .Select(a => a.ToString()).FirstOrDefault();
  }

  public static Dictionary<string, bool> Agents() {
    var d = new Dictionary<string, bool>();
    foreach (var l in Ask("--agents").Item2.Split('\n')) { var p = l.Trim().Split('\t'); if (p.Length == 2) d[p[0]] = p[1] != "-"; }
    return d;
  }

  public static string FindNgrok(string known) {
    var path = (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';').Where(d => d.Length > 2 && d[1] == ':').Select(d => { try { return Path.Combine(d, "ngrok.exe"); } catch (ArgumentException) { return ""; } });
    return new[] { known, @"C:\ngrok\ngrok.exe" }.Concat(path).FirstOrDefault(p => !string.IsNullOrEmpty(p) && File.Exists(p));
  }

  public static void Extract(string name, string file) {
    Directory.CreateDirectory(Env.Bin);
    byte[] want;
    using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)) using (var m = new MemoryStream()) { s.CopyTo(m); want = m.ToArray(); }
    if (File.Exists(file) && File.ReadAllBytes(file).SequenceEqual(want)) return;
    Retry(() => File.WriteAllBytes(file, want));
  }

  /// <summary>A program that was just stopped can hold its file for a moment.</summary>
  public static void Retry(Action a) {
    for (var i = 0; ; i++) {
      try { a(); return; } catch (IOException) { if (i == 20) throw; } catch (UnauthorizedAccessException) { if (i == 20) throw; }
      Thread.Sleep(250);
    }
  }

  /// <summary>Stops the companion in our folder, the launchers of scripts/setup-windows.ps1 and
  /// the ngrok that serves our address. Nothing else.</summary>
  public static void KillOurs(string ngrokAddress) {
    try {
      using (var q = new ManagementObjectSearcher("SELECT ProcessId, Name, ExecutablePath, CommandLine FROM Win32_Process WHERE Name='wscript.exe' OR Name='ngrok.exe' OR Name='chernobyl-companion.exe' OR Name='chernobyl-link.exe'"))
        foreach (ManagementObject o in q.Get()) {
          var name = (o["Name"] as string ?? "").ToLowerInvariant();
          var cmd = o["CommandLine"] as string ?? "";
          var ours = name == "chernobyl-link.exe" ? string.Equals(o["ExecutablePath"] as string, Env.Link, StringComparison.OrdinalIgnoreCase)
            : name == "chernobyl-companion.exe" ? string.Equals(o["ExecutablePath"] as string, Env.Companion, StringComparison.OrdinalIgnoreCase)
            : name == "wscript.exe" ? cmd.IndexOf(Path.Combine(Env.Bin, "companion.vbs"), StringComparison.OrdinalIgnoreCase) >= 0 || cmd.IndexOf(Path.Combine(Env.Bin, "ngrok-tunnel.vbs"), StringComparison.OrdinalIgnoreCase) >= 0
            : ngrokAddress != "" && cmd.Contains(ngrokAddress);
          if (!ours) continue;
          try { using (var p = Process.GetProcessById(Convert.ToInt32(o["ProcessId"]))) { p.Kill(); p.WaitForExit(5000); } }
          catch (ArgumentException) { } catch (InvalidOperationException) { } catch (System.ComponentModel.Win32Exception e) { Env.Log("stop " + name + ": " + e.Message); }
        }
    } catch (ManagementException e) { Env.Log("process list: " + e.Message); }
  }

  /// <summary>Autostart, Start menu entry and the Settings > Apps entry; takes over from setup-windows.ps1.</summary>
  public static void Register(bool autostart) {
    if (Env.IsTest) return;
    using (var run = Registry.CurrentUser.CreateSubKey(Env.RunKey)) {
      run.DeleteValue("CHERNOBYL companion", false);
      run.DeleteValue("CHERNOBYL ngrok", false);
      if (autostart) run.SetValue("CHERNOBYL", "\"" + Env.AppExe + "\" --tray"); else run.DeleteValue("CHERNOBYL", false);
    }
    foreach (var f in new[] { Path.Combine(Env.Bin, "companion.vbs"), Path.Combine(Env.Bin, "ngrok-tunnel.vbs"), Path.Combine(Env.Bin, "pair-phone.cmd"), Path.Combine(Path.GetDirectoryName(Env.Shortcut), "Pair phone with CHERNOBYL.lnk") }) File.Delete(f);
    using (var u = Registry.CurrentUser.CreateSubKey(Env.UninstallKey)) {
      u.SetValue("DisplayName", "CHERNOBYL"); u.SetValue("DisplayVersion", Env.Version); u.SetValue("Publisher", "N&D Co.");
      u.SetValue("DisplayIcon", Env.AppExe); u.SetValue("UninstallString", "\"" + Env.AppExe + "\" --uninstall");
      u.SetValue("URLInfoAbout", "https://ndcompany.in/open-source/chernobyl"); u.SetValue("NoModify", 1); u.SetValue("NoRepair", 1);
    }
    dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
    dynamic lnk = shell.CreateShortcut(Env.Shortcut);
    lnk.TargetPath = Env.AppExe; lnk.Description = "Use your AI agents from your phone"; lnk.Save();
  }

  /// <summary>One black or white dot per module with the four-module quiet zone scanners need.</summary>
  public static BitmapSource QrImage(string[] rows, int pixels) {
    var n = rows.Length + 8; var scale = Math.Max(1, pixels / n); var side = n * scale;
    var px = new byte[side * side];
    for (var y = 0; y < side; y++) for (var x = 0; x < side; x++) {
      int r = y / scale - 4, c = x / scale - 4;
      px[y * side + x] = (byte)(r >= 0 && c >= 0 && r < rows.Length && c < rows.Length && rows[r][c] == '1' ? 0 : 255);
    }
    var b = BitmapSource.Create(side, side, 96, 96, PixelFormats.Gray8, null, px, side); b.Freeze(); return b;
  }
}

/// <summary>The folder window of Explorer; the one in WinForms is the old tree.</summary>
static class FolderWindow {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class Dialog { }
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes(uint n, IntPtr types); void SetFileTypeIndex(uint i); void GetFileTypeIndex(out uint i);
    void Advise(IntPtr events, out uint cookie); void Unadvise(uint cookie);
    void SetOptions(uint o); void GetOptions(out uint o);
    void SetDefaultFolder(IShellItem f); void SetFolder(IShellItem f); void GetFolder(out IShellItem f); void GetCurrentSelection(out IShellItem f);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string s); void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string s);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string s); void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string s); void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string s);
    void GetResult(out IShellItem item);
  }
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr c, ref Guid h, ref Guid i, out IntPtr p); void GetParent(out IShellItem p);
    void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }

  public static string Pick(Window owner) {
    var d = (IFileDialog)new Dialog();
    uint o; d.GetOptions(out o);
    d.SetOptions(o | 0x20 | 0x40); // pick folders, real file system folders only
    d.SetTitle("Pick a folder your phone can work in"); d.SetOkButtonLabel("Use this folder");
    if (d.Show(new WindowInteropHelper(owner).Handle) != 0) return null;
    IShellItem item; string path;
    d.GetResult(out item); item.GetDisplayName(0x80058000, out path);
    return path;
  }
}

/// <summary>The person, as their phone said (ADR-029). The companion writes profile.json.</summary>
class Person {
  public string Name = "", Theme = "system";
  public BitmapSource Picture;
  /// <summary>Up to two first letters, as on the phone.</summary>
  public string Letters {
    get {
      var words = Name.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
      Func<string, string> first = w => StringInfo.GetNextTextElement(w).ToUpperInvariant();
      return words.Length == 0 ? "" : words.Length == 1 ? first(words[0]) : first(words[0]) + first(words[words.Length - 1]);
    }
  }

  public static Person Load(string path) {
    var p = new Person();
    try {
      if (!File.Exists(path)) return p;
      var v = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(path));
      object x;
      if (v.TryGetValue("name", out x) && x is string) p.Name = ((string)x).Trim();
      if (v.TryGetValue("theme", out x) && x is string) p.Theme = (string)x;
      if (v.TryGetValue("picture", out x) && x is string)
        using (var m = new MemoryStream(Convert.FromBase64String((string)x))) {
          var frame = new JpegBitmapDecoder(m, BitmapCreateOptions.None, BitmapCacheOption.OnLoad).Frames[0];
          frame.Freeze();
          p.Picture = frame;
        }
    } catch (Exception e) { Env.Log("profile.json: " + e.Message); } // what was read so far still counts
    return p;
  }

  public static bool WindowsIsDark() {
    using (var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")) return k != null && Equals(k.GetValue("AppsUseLightTheme"), 0);
  }
}

class Ui {
  readonly Service service;
  public readonly Window Window;
  readonly DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
  readonly WF.NotifyIcon tray;
  readonly List<string> folders = new List<string>();
  Dictionary<string, bool> agents;
  DateTime codeEnds, awayChecked;
  HashSet<string> phonesBefore; bool nameAwaited;
  bool polling, away, quitting;
  string trayText = "";
  const int CodeSeconds = 300;

  T Get<T>(string name) where T : class { return (T)Window.FindName(name); }
  void Text(string name, string text) { var t = Get<TextBlock>(name); if (t.Text != text) t.Text = text; }

  public Ui(Service s) {
    service = s;
    using (var x = Assembly.GetExecutingAssembly().GetManifestResourceStream("Main.xaml")) Window = (Window)XamlReader.Load(x);
    using (var icon = System.Drawing.Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location))
      Window.Icon = Imaging.CreateBitmapSourceFromHIcon(icon.Handle, Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
    Window.Closing += (o, e) => { if (!quitting) { e.Cancel = true; Window.Hide(); if (!service.Running) Quit(); } };

    Get<Button>("AddFolder").Click += (o, e) => AddFolder();
    Get<Button>("KeepAccount").Click += (o, e) => NewAccount(true); Get<Button>("AddAccount").Click += (o, e) => NewAccount(false);
    Get<Button>("Save").Click += (o, e) => Save();
    Get<Button>("Settings").Click += (o, e) => ShowSetup();
    Get<Button>("TurnOff").Click += (o, e) => TurnOff();
    Get<Button>("Connect").Click += (o, e) => ShowConnect();
    Get<Button>("NewCode").Click += (o, e) => MakeCode();
    Get<Button>("Done").Click += (o, e) => ShowHome();
    Get<Button>("Firewall").Click += (o, e) => AllowFirewall();
    Get<Button>("Network").Click += (o, e) => Open("ms-settings:network");
    Get<Hyperlink>("GetApp").Click += (o, e) => Open("https://github.com/NDcompany/Chernobyl/releases/latest");

    tray = new WF.NotifyIcon { Icon = System.Drawing.Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location), Text = "CHERNOBYL", Visible = true };
    tray.ContextMenuStrip = new WF.ContextMenuStrip();
    tray.ContextMenuStrip.Items.Add("Open CHERNOBYL", null, (o, e) => Show());
    tray.ContextMenuStrip.Items.Add("Connect a phone", null, (o, e) => { Show(); if (service.Running) ShowConnect(); });
    tray.ContextMenuStrip.Items.Add("Turn off", null, (o, e) => TurnOff());
    tray.MouseClick += (o, e) => { if (e.Button == WF.MouseButtons.Left) Show(); };
    Me();
    timer.Tick += (o, e) => Poll();
    timer.Start();
  }

  public void Show() { Window.Show(); if (Window.WindowState == WindowState.Minimized) Window.WindowState = WindowState.Normal; Window.Activate(); Poll(); }

  void Page(string name) {
    foreach (var p in new[] { "SetupPage", "HomePage", "ConnectPage" }) Get<StackPanel>(p).Visibility = p == name ? Visibility.Visible : Visibility.Collapsed;
    if (name != "ConnectPage") Get<Image>("Qr").Source = null; // a code never stays behind another page
  }
  bool On(string page) { return Get<StackPanel>(page).Visibility == Visibility.Visible; }

  // ---- setup and settings
  public async void ShowSetup() {
    var c = service.Choices;
    folders.Clear(); folders.AddRange(c.Folders); DrawFolders();
    Text("SetupTitle", Choices.Exists ? "Settings" : "Set up CHERNOBYL");
    Text("SetupError", "");
    Get<Button>("Save").Content = Choices.Exists ? "Save" : "Continue";
    Get<CheckBox>("KeepAwake").IsChecked = c.KeepAwake; Get<CheckBox>("Autostart").IsChecked = c.Autostart; Get<CheckBox>("Approvals").IsChecked = c.Approvals;
    Get<CheckBox>("Onion").IsChecked = c.Onion;
    Get<TextBox>("Ngrok").Text = c.Ngrok; Get<Expander>("Advanced").IsExpanded = c.Ngrok != "";
    Page("SetupPage");
    if (agents == null) agents = await Task.Run(() => Tools.Agents());
    var panel = Get<StackPanel>("Agents"); panel.Children.Clear();
    AgentBox(panel, "claude", "Claude Code", c.Claude); AgentBox(panel, "codex", "Codex", c.Codex); AgentBox(panel, "antigravity", "Antigravity", c.Antigravity);
    foreach (var m in Choices.More) if (Has(m[0])) AgentBox(panel, m[0], m[1], c.Others.Contains(m[0]) || !Choices.Exists);
    if (Has("antigravity")) DrawAccounts(null);
    Get<CheckBox>("Approvals").Visibility = Has("claude") ? Visibility.Visible : Visibility.Collapsed;
    if (!agents.Values.Any(v => v))
      panel.Children.Add(new TextBlock { Text = "No agent found. Install Claude Code, Codex, Antigravity, Hermes, Goose, Copilot or Crush on this PC and sign in once, then open CHERNOBYL again.", TextWrapping = TextWrapping.Wrap, Foreground = Paint("Error") });
  }
  bool Has(string a) { return agents != null && agents.ContainsKey(a) && agents[a]; }
  Brush Paint(string name) { return (Brush)Window.FindResource(name); }

  // ---- the name, picture and theme chosen on the phone (ADR-029)
  /// <summary>Read again only when the file or Windows' own setting changed.</summary>
  void Me() {
    var file = new FileInfo(Env.Me);
    var windowsDark = Person.WindowsIsDark();
    var now = (file.Exists ? file.LastWriteTimeUtc.Ticks + "" : "none") + windowsDark;
    if (now == meSeen) return;
    meSeen = now;
    var p = Person.Load(Env.Me);
    Theme(p.Theme == "dark" || (p.Theme != "light" && windowsDark));
    Text("Hello", p.Name == "" ? "CHERNOBYL" : "Hello, " + p.Name);
    Text("Letters", p.Picture == null ? p.Letters : "");
    var me = Get<Border>("Me");
    me.Background = p.Picture == null ? null : new ImageBrush(p.Picture) { Stretch = Stretch.UniformToFill };
    me.Visibility = p.Picture == null && p.Letters == "" ? Visibility.Collapsed : Visibility.Visible;
    System.Windows.Automation.AutomationProperties.SetName(me, p.Picture == null ? "" : "Your picture");
  }
  string meSeen;

  static readonly string[] Dark = { "Paper", "#0B0B0D", "Ink", "#F4F4F5", "Text", "#F2F2F3", "Text2", "#A6A6AD", "Line", "#2E2E34", "Quiet", "#1A1A1E", "Good", "#12241A", "Bad", "#2C1517", "Error", "#F08A84" };
  static readonly string[] Light = { "Paper", "#FFFFFF", "Ink", "#050505", "Text", "#111111", "Text2", "#666666", "Line", "#D2D2D2", "Quiet", "#F3F3F3", "Good", "#EAF4EE", "Bad", "#FBECEB", "Error", "#A32B2B" };
  void Theme(bool dark) {
    var c = dark ? Dark : Light;
    for (var i = 0; i < c.Length; i += 2) Window.Resources[c[i]] = new SolidColorBrush((Color)ColorConverter.ConvertFromString(c[i + 1]));
    var on = dark ? 1 : 0; // the title bar; older Windows 10 has no such setting and says so
    DwmSetWindowAttribute(new WindowInteropHelper(Window).EnsureHandle(), 20, ref on, 4);
    if (!On("SetupPage")) return;
    DrawFolders(); // a problem's colour is set when it is drawn
  }
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int what, ref int value, int size);

  void AgentBox(Panel panel, string id, string label, bool on) {
    var has = Has(id);
    panel.Children.Add(new CheckBox { Tag = id, Content = has ? label : label + " (not installed)", IsEnabled = has, IsChecked = has && on });
  }
  bool Chosen(string id, bool before) {
    var box = Get<StackPanel>("Agents").Children.OfType<CheckBox>().FirstOrDefault(b => (string)b.Tag == id);
    return box == null ? before : box.IsEnabled && box.IsChecked == true; // no box: still looking for the agents
  }

  // ---- several Antigravity accounts (ADR-034)
  async void DrawAccounts(string said) {
    var r = await Task.Run(() => Tools.Ask("--sign-in list --json"));
    if (r.Item1 != 0) return;
    var panel = Get<StackPanel>("AccountList"); panel.Children.Clear();
    var known = false;
    foreach (Dictionary<string, object> a in new JavaScriptSerializer().Deserialize<ArrayList>(r.Item2)) {
      var id = (string)a["id"]; var name = (string)a["name"]; var on = (bool)a["active"];
      known |= on;
      var row = Row(on ? name + " (in use)" : name, null, "Remove", () => {
        if (MessageBox.Show(Window, "Forget " + name + "? " + (on ? "Antigravity stays signed in with it." : "To use it again you sign in again."), "CHERNOBYL", MessageBoxButton.OKCancel, MessageBoxImage.Question) == MessageBoxResult.OK) Account("Removing...", "remove " + id);
      });
      if (!on) {
        var use = new Button { Content = "Use", Padding = new Thickness(10, 3, 10, 3), Margin = new Thickness(0, 0, 6, 0), VerticalAlignment = VerticalAlignment.Center, Style = (Style)Window.FindResource("Outline"), FontSize = 12 };
        System.Windows.Automation.AutomationProperties.SetName(use, "Use " + name);
        use.Click += (o, e) => Account("Changing the account...", "use " + id);
        DockPanel.SetDock(use, Dock.Right); row.Children.Insert(1, use);
      }
      panel.Children.Add(row);
    }
    Get<Button>("KeepAccount").Visibility = known ? Visibility.Collapsed : Visibility.Visible;
    Get<StackPanel>("Accounts").Visibility = Visibility.Visible;
    Get<StackPanel>("Accounts").IsEnabled = true;
    Text("AccountText", said ?? "");
  }

  /// <summary>One change; the companion says in a sentence what came of it.</summary>
  async void Account(string busy, string what) {
    Get<StackPanel>("Accounts").IsEnabled = false; Text("AccountText", busy);
    var r = await Task.Run(() => Tools.Ask("--sign-in " + what));
    if (r.Item1 == 0 && what.EndsWith("\"")) Get<TextBox>("AccountName").Text = ""; // the typed name is saved
    DrawAccounts(Sentence(r.Item2));
  }
  static string Sentence(string s) {
    s = s.Trim().Split('\n').Last().Replace("[companion] ", "").Trim();
    return s == "" ? "That didn't work. Try again in a few seconds." : char.ToUpper(s[0]) + s.Substring(1) + ".";
  }

  void NewAccount(bool present) {
    var name = Tools.AccountName(Get<TextBox>("AccountName").Text);
    if (name == "") { Text("AccountText", "Type a name for the account first."); Get<TextBox>("AccountName").Focus(); return; }
    if (present) Account("Saving...", "save \"" + name + "\"");
    else Account("Sign in with the other account in the window that opened. This waits until you are done.", "add \"" + name + "\"");
  }

  void DrawFolders() {
    var panel = Get<StackPanel>("Folders"); panel.Children.Clear();
    foreach (var f in folders.ToArray()) {
      string why; var ok = Choices.Usable(f, out why); var folder = f;
      panel.Children.Add(Row(f, ok ? null : why, "Remove", () => { folders.Remove(folder); DrawFolders(); }));
    }
  }

  DockPanel Row(string text, string problem, string action, Action run) {
    var row = new DockPanel { Margin = new Thickness(0, 3, 0, 3) };
    var b = new Button { Content = action, Padding = new Thickness(10, 3, 10, 3), VerticalAlignment = VerticalAlignment.Center, Style = (Style)Window.FindResource("Outline"), FontSize = 12 };
    System.Windows.Automation.AutomationProperties.SetName(b, action + " " + text);
    b.Click += (o, e) => run();
    DockPanel.SetDock(b, Dock.Right); row.Children.Add(b);
    var t = new TextBlock { TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 10, 0) };
    t.Inlines.Add(new Run(text));
    if (problem != null) { t.Inlines.Add(new LineBreak()); t.Inlines.Add(new Run(problem) { Foreground = Paint("Error") }); }
    row.Children.Add(t);
    return row;
  }

  void AddFolder() {
    var f = FolderWindow.Pick(Window); string why;
    if (f == null) return;
    if (!Choices.Usable(f, out why)) { Text("SetupError", why); return; }
    Text("SetupError", "");
    if (!folders.Contains(f, StringComparer.OrdinalIgnoreCase)) folders.Add(f);
    DrawFolders();
  }

  async void Save() {
    string why; var old = service.Choices;
    var address = Choices.CleanAddress(Get<TextBox>("Ngrok").Text);
    if (!folders.Any(f => Choices.Usable(f, out why))) { Text("SetupError", "Add at least one folder first."); return; }
    if (address == null) { Text("SetupError", "That ngrok address doesn't look right. It should look like my-name.ngrok-free.app."); return; }
    if (address != "" && Tools.FindNgrok(old.NgrokExe) == null) { Text("SetupError", "The ngrok program is not on this PC. Install it from ngrok.com and sign in to it, or leave the address empty."); return; }
    var c = new Choices {
      Folders = folders.ToList(), Claude = Chosen("claude", old.Claude), Codex = Chosen("codex", old.Codex), Antigravity = Chosen("antigravity", old.Antigravity),
      Others = Choices.More.Select(m => m[0]).Where(k => Chosen(k, old.Others.Contains(k))).ToList(),
      KeepAwake = Get<CheckBox>("KeepAwake").IsChecked == true, Autostart = Get<CheckBox>("Autostart").IsChecked == true, Approvals = Get<CheckBox>("Approvals").IsChecked == true,
      Onion = Get<CheckBox>("Onion").IsChecked == true, Ngrok = address, NgrokExe = old.NgrokExe
    };
    var first = !Choices.Exists;
    Get<Button>("Save").IsEnabled = false;
    try {
      service.Choices = c;
      await Task.Run(() => {
        service.Start();
        Tools.Register(c.Autostart);
        if (!Env.IsTest && old.Approvals && !c.Approvals) Tools.Ask("--uninstall-hooks");
      });
      awayChecked = DateTime.MinValue;
      ShowHome();
      if (first && (await Task.Run(() => service.Phones())).Count == 0) { await WaitUntilUp(); ShowConnect(); }
    } catch (Exception e) { Env.Log("save: " + e); Text("SetupError", "That didn't work: " + e.Message); }
    finally { Get<Button>("Save").IsEnabled = true; }
  }

  async Task WaitUntilUp() { for (var i = 0; i < 40 && await Task.Run(() => service.Connected()) < 0; i++) await Task.Delay(250); }

  // ---- home
  public void ShowHome() { Page("HomePage"); Poll(); }

  async void Poll() {
    if (polling || quitting) return;
    polling = true;
    try {
      var visible = Window.IsVisible;
      var n = await Task.Run(() => service.Connected());
      var phones = visible && !On("SetupPage") ? await Task.Run(() => service.Phones()) : null;
      Status(n); Me();
      if (phones != null) { DrawPhones(phones); Paired(phones); }
      if (On("ConnectPage")) Countdown();
      if (visible && On("HomePage") && DateTime.UtcNow - awayChecked > TimeSpan.FromMinutes(2)) {
        awayChecked = DateTime.UtcNow;
        away = await Task.Run(() => service.AwayWorks());
        if (!away) awayChecked = DateTime.UtcNow.AddSeconds(-105); // look again in 15 s
        AwayStatus();
      }
    } catch (Exception e) { Env.Log("poll: " + e.Message); }
    finally { polling = false; }
  }

  void Status(int connected) {
    string title, text, colour = "Quiet";
    var trouble = service.CompanionTrouble;
    if (connected > 0) { title = connected == 1 ? "Your phone is connected" : connected + " phones are connected"; text = "You can use your agents from it now."; colour = "Good"; }
    else if (connected == 0) { title = "Ready"; text = "This PC is waiting for your phone. Idle agent sessions stay available."; colour = "Good"; }
    else if (trouble != null) { title = "CHERNOBYL can't start"; text = Plain(trouble); colour = "Bad"; }
    else { title = "Starting..."; text = "This takes a few seconds."; }
    Text("StatusTitle", title); Text("StatusText", text); Get<Border>("StatusBox").SetResourceReference(Border.BackgroundProperty, colour);
    var tip = "CHERNOBYL: " + title;
    if (tip != trayText) tray.Text = trayText = tip;
  }

  /// <summary>The companion's own last line, in words a person can act on.</summary>
  public static string Plain(string line) {
    if (line.Contains("10048") || line.Contains("Only one usage of each socket")) return "Another program on this PC uses the same connection port. Restart the PC and open CHERNOBYL again.";
    if (line.Contains("journal") || line.Contains("lock")) return "Another copy of CHERNOBYL is still running. Restart the PC and open CHERNOBYL again.";
    if (line.Contains("workspace")) return "One of your folders can't be used. Open Settings and check the folder list.";
    return "It keeps trying. Details for support: " + line.Replace("[companion] ", "");
  }

  void DrawPhones(List<Service.Phone> phones) {
    var panel = Get<StackPanel>("Phones"); var now = string.Join("\n", phones.Select(p => p.Id + p.Name)) + "."; // "." so an empty list is drawn once
    if ((panel.Tag as string) == now) return;
    panel.Tag = now; panel.Children.Clear();
    if (phones.Count == 0) panel.Children.Add(new TextBlock { Text = "No phone yet. Press Connect a phone.", Style = (Style)Window.FindResource("Note") });
    foreach (var p in phones) {
      var phone = p;
      panel.Children.Add(Row(p.Name, null, "Remove", async () => {
        if (MessageBox.Show(Window, "Remove " + phone.Name + "? It can't reach this PC again until you connect it with a new code.", "CHERNOBYL", MessageBoxButton.OKCancel, MessageBoxImage.Question) != MessageBoxResult.OK) return;
        var r = await Task.Run(() => Tools.Ask("--revoke " + phone.Id));
        if (r.Item1 != 0) MessageBox.Show(Window, "That phone could not be removed. Try again in a few seconds.", "CHERNOBYL");
        Poll();
      }));
    }
  }

  void AwayStatus() {
    Text("AwayText", service.Choices.Ngrok == "" && !service.Choices.Onion ? "Not set up. Your phone reaches this PC on your home Wi-Fi only. To use it anywhere, open Settings and turn on \"Use it away from home\"."
      : away ? "Working. Your phone can reach this PC from anywhere, as long as the PC is on and online."
      : "Not working right now. Your phone reaches this PC on your home Wi-Fi only. CHERNOBYL keeps trying.");
  }

  // ---- connect a phone
  async void ShowConnect() {
    Page("ConnectPage");
    Text("HelpText", (service.Choices.Onion ? "The first connection away from home takes up to half a minute." : "Your phone and this PC must be on the same Wi-Fi the first time" + (service.Choices.Ngrok == "" ? "" : ", unless the ngrok address works") + ".") + " If it still doesn't connect, let CHERNOBYL through Windows Firewall, and check that Windows treats your home network as Private.");
    phonesBefore = new HashSet<string>((await Task.Run(() => service.Phones())).Select(p => p.Id));
    MakeCode();
  }

  async void MakeCode() {
    Get<Button>("NewCode").IsEnabled = false; Text("QrText", "Making a code...");
    try {
      var code = await Task.Run(() => service.NewCode());
      if (!On("ConnectPage")) return;
      Get<Image>("Qr").Source = Tools.QrImage(code.Rows, 380);
      codeEnds = DateTime.UtcNow.AddSeconds(CodeSeconds); Countdown();
    } catch (Exception e) { Get<Image>("Qr").Source = null; codeEnds = DateTime.MinValue; Text("QrText", e.Message); }
    finally { Get<Button>("NewCode").IsEnabled = true; }
  }

  void Countdown() {
    if (codeEnds == DateTime.MinValue) return;
    var left = codeEnds - DateTime.UtcNow;
    if (left <= TimeSpan.Zero) { codeEnds = DateTime.MinValue; Get<Image>("Qr").Source = null; Text("QrText", "This code has expired. Press New code."); }
    else Text("QrText", left.TotalSeconds > 60 ? "Works once, for the next " + Math.Ceiling(left.TotalMinutes) + " minutes." : "Works once, for less than a minute.");
  }

  void Paired(List<Service.Phone> phones) {
    if (!On("ConnectPage") || phonesBefore == null) return;
    var added = phones.FirstOrDefault(p => !phonesBefore.Contains(p.Id));
    if (added == null) return;
    // the phone says its name a moment after it paired
    if (added.Name.StartsWith("Phone added ") && !nameAwaited) { nameAwaited = true; return; }
    phonesBefore = null; nameAwaited = false; Get<Image>("Qr").Source = null; codeEnds = DateTime.MinValue;
    ShowHome();
    tray.ShowBalloonTip(4000, "CHERNOBYL", added.Name + " is connected. You only need to do this once.", WF.ToolTipIcon.Info);
  }

  void AllowFirewall() {
    var rule = "advfirewall firewall add rule name=\"CHERNOBYL\" dir=in action=allow protocol=TCP localport=" + service.ServerPort + " profile=private program=\"" + Env.Companion + "\"";
    try {
      using (var p = Process.Start(new ProcessStartInfo("netsh.exe", rule) { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden })) p.WaitForExit(15000);
      MessageBox.Show(Window, "Done. Scan the code again.", "CHERNOBYL");
    } catch (System.ComponentModel.Win32Exception) { } // the person said no to Windows' question
  }

  static void Open(string address) { try { Process.Start(address).Dispose(); } catch (NullReferenceException) { } catch (Exception e) { Env.Log("open: " + e.Message); } }

  void TurnOff() {
    Show();
    if (MessageBox.Show(Window, "Turn CHERNOBYL off? Your phone can't reach this PC until you open it again.", "CHERNOBYL", MessageBoxButton.OKCancel, MessageBoxImage.Question) == MessageBoxResult.OK) Quit();
  }
  public void Quit() { quitting = true; timer.Stop(); tray.Visible = false; tray.Dispose(); service.Stop(); Application.Current.Shutdown(); }
}

static class Program {
  [STAThread]
  static int Main(string[] args) {
    ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
    if (args.Contains("--self-test")) return SelfTest.Run();
    if (args.Contains("--uninstall")) return Uninstall();
    var id = Env.IsTest ? "-test" : "";
    using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\CHERNOBYL-app-show" + id))
    using (var quit = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\CHERNOBYL-app-quit" + id))
    using (var one = new Mutex(false, @"Local\CHERNOBYL-app" + id)) {
      var me = Assembly.GetExecutingAssembly().Location;
      if (!string.Equals(me, Env.AppExe, StringComparison.OrdinalIgnoreCase)) {
        // a downloaded copy: put it in place of the installed one, then start that
        try {
          if (!Take(one, 0)) { quit.Set(); if (!Take(one, 15000)) throw new IOException("The running copy did not close."); }
          quit.Reset();
          Directory.CreateDirectory(Env.Bin);
          Tools.Retry(() => File.Copy(me, Env.AppExe, true));
          // a file from the internet carries a mark that makes Windows ask again at every sign-in
          DeleteFile(Env.AppExe + ":Zone.Identifier");
          one.ReleaseMutex();
          Process.Start(new ProcessStartInfo(Env.AppExe, args.Contains("--tray") ? "--tray" : "") { UseShellExecute = false }).Dispose();
          return 0;
        } catch (Exception e) { Env.Log("install: " + e); MessageBox.Show("CHERNOBYL could not be installed: " + e.Message + "\n\nRestart the PC and try again.", "CHERNOBYL"); return 1; }
      }
      if (!Take(one, 0)) { show.Set(); return 0; }
      try { return RunApp(args, show, quit); } finally { one.ReleaseMutex(); }
    }
  }

  static bool Take(Mutex m, int ms) { try { return m.WaitOne(ms); } catch (AbandonedMutexException) { return true; } }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool DeleteFile(string path);

  static int RunApp(string[] args, WaitHandle show, WaitHandle quit) {
    var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
    app.DispatcherUnhandledException += (o, e) => { Env.Log("error: " + e.Exception); e.Handled = true; };
    var service = new Service { Choices = Choices.Load() };
    Tools.KillOurs(service.Choices.Ngrok);
    Tools.Extract("companion.exe", Env.Companion);
    var ui = new Ui(service);
    string why;
    var ready = service.Choices.Folders.Any(f => Choices.Usable(f, out why));
    if (Choices.Exists && ready) { service.Start(); Tools.Register(service.Choices.Autostart); ui.ShowHome(); if (!args.Contains("--tray")) ui.Show(); }
    else { ui.ShowSetup(); ui.Show(); }
    ThreadPool.RegisterWaitForSingleObject(show, (s, t) => app.Dispatcher.BeginInvoke(new Action(ui.Show)), null, -1, false);
    ThreadPool.RegisterWaitForSingleObject(quit, (s, t) => app.Dispatcher.BeginInvoke(new Action(ui.Quit)), null, -1, true);
    app.SessionEnding += (o, e) => ui.Quit();
    Env.Log("started " + Env.Version);
    return app.Run();
  }

  static int Uninstall() {
    if (MessageBox.Show("Remove CHERNOBYL from this PC? Your phone won't be able to reach it any more. Your project folders are not touched.", "CHERNOBYL", MessageBoxButton.OKCancel, MessageBoxImage.Question) != MessageBoxResult.OK) return 0;
    using (var quit = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\CHERNOBYL-app-quit" + (Env.IsTest ? "-test" : "")))
    using (var one = new Mutex(false, @"Local\CHERNOBYL-app" + (Env.IsTest ? "-test" : ""))) { if (!Take(one, 0)) { quit.Set(); Take(one, 15000); } }
    if (!Env.IsTest) Tools.Ask("--uninstall-hooks");
    Tools.KillOurs(Choices.Load().Ngrok);
    if (!Env.IsTest) {
      using (var run = Registry.CurrentUser.CreateSubKey(Env.RunKey)) run.DeleteValue("CHERNOBYL", false);
      Registry.CurrentUser.DeleteSubKey(Env.UninstallKey, false);
      File.Delete(Env.Shortcut);
      if (MessageBox.Show("Also delete the list of connected phones, the history, the settings and the saved Antigravity accounts?", "CHERNOBYL", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) == MessageBoxResult.Yes) {
        Tools.Ask("--sign-in clear");
        Environment.SetEnvironmentVariable("HOST_TOKEN", null, EnvironmentVariableTarget.User);
        try { Directory.Delete(Env.Data, true); } catch (IOException e) { MessageBox.Show("Some files could not be deleted: " + e.Message, "CHERNOBYL"); }
      }
    }
    try { Tools.Retry(() => { File.Delete(Env.Companion); File.Delete(Env.Link); }); } catch (IOException) { }
    // this file is running, so a hidden command deletes it a moment later, then the folder if it is empty
    Process.Start(new ProcessStartInfo("cmd.exe", "/c ping -n 3 127.0.0.1 >nul & del \"" + Env.AppExe + "\" & rmdir \"" + Env.Bin + "\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath() }).Dispose();
    return 0;
  }
}

/// <summary>`CHERNOBYL.exe --self-test`: the choices and the files they become. Exit code 0 when all hold.</summary>
static class SelfTest {
  static int bad;
  static void Check(string what, bool ok) { if (!ok) { bad++; Console.Error.WriteLine("FAIL " + what); } else Console.Error.WriteLine("ok   " + what); }
  public static int Run() {
    var tmp = Path.Combine(Path.GetTempPath(), "chb-app-test-" + Process.GetCurrentProcess().Id);
    Directory.CreateDirectory(tmp);
    try {
      string why;
      Check("a normal folder", Choices.Usable(tmp, out why));
      Check("not a drive", !Choices.Usable(Path.GetPathRoot(tmp), out why) && why.Contains("drive"));
      Check("not the user folder", !Choices.Usable(Env.Profile, out why) && !Choices.Usable(Path.GetDirectoryName(Env.Profile), out why));
      Check("not a missing folder", !Choices.Usable(Path.Combine(tmp, "gone"), out why));
      Check("address cleaned", Choices.CleanAddress(" https://My-Name.ngrok-free.app/ ") == "my-name.ngrok-free.app" && Choices.CleanAddress("") == "");
      Check("bad address refused", Choices.CleanAddress("a b.c") == null && Choices.CleanAddress("x.app --config y") == null && Choices.CleanAddress("localhost") == null);
      var json = new JavaScriptSerializer();
      var old = json.Deserialize<Dictionary<string, object>>("{\"version\":1,\"name\":\"PC\",\"server\":{\"port\":9001,\"bind\":\"127.0.0.1\"},\"terminal\":{\"enabled\":false},\"adapters\":[{\"id\":\"mock-1\",\"type\":\"mock\",\"enabled\":true},{\"id\":\"oc\",\"type\":\"opencode\",\"enabled\":true,\"endpoint\":\"http://127.0.0.1:4096\"},{\"id\":\"agy-1\",\"type\":\"antigravity\",\"model\":\"gemini-3.8-flash-low\"}]}");
      var text = json.Serialize(new Choices { Folders = new List<string> { tmp, Path.Combine(tmp, "gone") }, Codex = false }.ToConfig(old));
      Check("keeps what it does not own", text.Contains("4096") && text.Contains("gemini-3.8-flash-low") && text.Contains("9001") && text.Contains("\"name\":\"PC\""));
      Check("leaves out a missing folder", !text.Contains("gone"));
      Check("demo off, codex off, encryption required", text.Contains("\"type\":\"mock\",\"enabled\":false") && Regex.IsMatch(text, "\"type\":\"codex\",\"enabled\":false") && text.Contains("\"requireE2e\":true"));
      Check("another agent only when chosen", !text.Contains("\"goose\"") && json.Serialize(new Choices { Folders = new List<string> { tmp }, Others = new List<string> { "goose" } }.ToConfig(old)).Contains("\"type\":\"goose\",\"enabled\":true"));
      var none = json.Serialize(new Choices().ToConfig(new Dictionary<string, object>()));
      Check("no folder, no agent", !none.Contains("\"enabled\":true"));
      var q = Tools.QrImage(new[] { "10", "01" }, 100);
      Check("code drawn with its quiet zone", q.PixelWidth == 100 && q.PixelHeight == 100);
      Check("a phone without a name gets its date", Service.PhoneName("ab", "ab", 1798049637993).StartsWith("Phone added ") && Service.PhoneName("ab", "Pixel", 1) == "Pixel");
      Check("a name for an account is one word on a command line", Tools.AccountName(" Zo\u00eb's \"work\" \\\n") == "Zo\u00eb's work");
      Check("plain words", Ui.Plain("[companion] server start failed: os error 10048").Contains("Another program"));
      var me = Path.Combine(tmp, "me.json");
      Check("nobody said a name yet", Person.Load(me).Name == "" && Person.Load(me).Theme == "system");
      File.WriteAllText(me, "{\"name\":\"Zo\u00eb van Dijk\",\"theme\":\"dark\",\"picture\":\"/9j/broken\"}");
      var zoe = Person.Load(me);
      Check("a name, a theme and a broken picture", zoe.Letters == "ZD" && zoe.Theme == "dark" && zoe.Picture == null);
      using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("companion.exe")) Check("companion inside", s != null && s.Length > 100000);
      using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("link.exe")) Check("link inside", s != null && s.Length > 100000);
      using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("Main.xaml")) Check("screens load", ((Window)XamlReader.Load(s)).FindName("Qr") != null);
    } finally { Directory.Delete(tmp, true); }
    return bad == 0 ? 0 : 1;
  }
}
