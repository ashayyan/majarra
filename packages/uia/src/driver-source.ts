/**
 * The helper that runs on Windows: C# compiled at start by Windows PowerShell 5.1 (always on
 * Windows 10 and 11, so nothing is downloaded or installed). It reads the screen through native
 * COM UI Automation (`IUIAutomation`), which T-B2 showed reads Notepad's text where the managed
 * `System.Windows.Automation` client did not, and acts through `SendInput`.
 *
 * Rules the helper keeps on its own, whatever Node asks:
 * - every action names the window the gate checked (`hwnd:pid`), and is refused when another
 *   window is in front now, checked again between batches of typed keys;
 * - a click lands only on a window of the same app;
 * - the password check reads UI Automation's IsPassword and the Win32 password style, and says
 *   it cannot tell when UI Automation fails, so the gate types nothing;
 * - `look` never reads a password field's value.
 * - `shot` (P4-B4) takes a picture of the checked window in memory, checks again that it is still
 *   in front, and sends it back over the pipe; it is never written to disk. Windows' own text
 *   recognition (Windows.Media.Ocr, set up by the script) reads its words for the gate's check;
 *   when it cannot, the words come back as `-` and the gate keeps no picture.
 * - `open` (P4-Q1) starts a program by its bare file name, as Windows' Run box finds it (App Paths,
 *   the Windows folders, PATH), in the Documents folder, and brings its window to the front; a
 *   name with a folder, or anything but a plain `.exe` file name, is refused. The gate checked the
 *   name against the bot's allowed apps before this runs.
 * - `pwshown` (P4-B4) looks for a password field anywhere in the window, and says it cannot tell
 *   when UI Automation fails.
 *
 * Protocol, one line each way, every field base64 of UTF-8, so the pipes carry only ASCII:
 *   request:  `<id> <op> [args...]`
 *   response: `<id> ok <result>` or `<id> err <message>`
 * The helper prints `ready` once compiled.
 */

export const CSHARP_SOURCE = String.raw`
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace Majarra.Pc {

[ComImport, Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IUIAutomation {
  void _CompareElements();
  void _CompareRuntimeIds();
  void _GetRootElement();
  IUIAutomationElement ElementFromHandle(IntPtr hwnd);
  IUIAutomationElement ElementFromPoint(UiaPoint pt);
  IUIAutomationElement GetFocusedElement();
  void _GetRootElementBuildCache();
  void _ElementFromHandleBuildCache();
  void _ElementFromPointBuildCache();
  void _GetFocusedElementBuildCache();
  void _CreateTreeWalker();
  IUIAutomationTreeWalker get_ControlViewWalker();
}

[ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IUIAutomationElement {
  void _SetFocus();
  void _GetRuntimeId();
  void _FindFirst();
  void _FindAll();
  void _FindFirstBuildCache();
  void _FindAllBuildCache();
  void _BuildUpdatedCache();
  [return: MarshalAs(UnmanagedType.Struct)]
  object GetCurrentPropertyValue(int propertyId);
  void _GetCurrentPropertyValueEx();
  void _GetCachedPropertyValue();
  void _GetCachedPropertyValueEx();
  void _GetCurrentPatternAs();
  void _GetCachedPatternAs();
  [return: MarshalAs(UnmanagedType.IUnknown)]
  object GetCurrentPattern(int patternId);
}

[StructLayout(LayoutKind.Sequential)]
public struct UiaPoint { public int X, Y; }

[ComImport, Guid("32eba289-3583-42c9-9c59-3b6d9a1e9b6a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IUIAutomationTextPattern {
  void _RangeFromPoint();
  void _RangeFromChild();
  IUIAutomationTextRangeArray GetSelection();
}

[ComImport, Guid("ce4ae76a-e717-4c98-81ea-47371d028eb6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IUIAutomationTextRangeArray {
  int get_Length();
  IUIAutomationTextRange GetElement(int index);
}

[ComImport, Guid("a543cc6a-f4ae-494b-8239-c814481187a8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IUIAutomationTextRange {
  void _Clone();
  void _Compare();
  void _CompareEndpoints();
  void _ExpandToEnclosingUnit();
  void _FindAttribute();
  void _FindText();
  void _GetAttributeValue();
  void _GetBoundingRectangles();
  void _GetEnclosingElement();
  [return: MarshalAs(UnmanagedType.BStr)]
  string GetText(int maxLength);
}

[ComImport, Guid("4042c624-389c-4afc-a630-9df854a541fc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IUIAutomationTreeWalker {
  void _GetParentElement();
  IUIAutomationElement GetFirstChildElement(IUIAutomationElement element);
  void _GetLastChildElement();
  IUIAutomationElement GetNextSiblingElement(IUIAutomationElement element);
}

public class PcFail : Exception {
  public PcFail(string message) : base(message) { }
}

public static class Driver {
  const int BoundingRectangle = 30001, ProcessId = 30002, LocalizedControlType = 30004, Name = 30005,
    HasKeyboardFocus = 30008, IsEnabled = 30010, IsPassword = 30019, IsOffscreen = 30022, ValueValue = 30045;
  const int MaxNodes = 300, MaxDepth = 12, MaxValue = 500, MaxLook = 12000, Batch = 40;
  const int TextPatternId = 10014, MaxPointText = 2000, MaxPointName = 300;
  const int MaxScan = 2000, MaxWindowSide = 20000;

  /** P4-B4: Windows' text recognition, set by the script when this PC has it; null otherwise. */
  public static Func<byte[], string> Ocr;

  static IUIAutomation uia;

  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }
  [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO {
    public int cbSize; public uint flags; public IntPtr hwndActive, hwndFocus, hwndCapture, hwndMenuOwner, hwndMoveSize, hwndCaret; public RECT rcCaret;
  }

  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")] static extern IntPtr SendMessageTimeoutSel(IntPtr hWnd, uint msg, out int start, out int end, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")] static extern IntPtr SendMessageTimeoutText(IntPtr hWnd, uint msg, IntPtr w, StringBuilder l, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll")] static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumChildProc callback, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumChildProc callback, IntPtr lParam);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder name, ref int size);

  public static void Init() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
    uia = (IUIAutomation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("ff48dba4-60ef-4201-aa87-54103eef594e")));
  }

  static string D(string b64) { return Encoding.UTF8.GetString(Convert.FromBase64String(b64)); }
  static string E(string text) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(text ?? "")); }

  public static string Handle(string line) {
    string[] f = (line ?? "").Trim().Split(' ');
    string id = f.Length > 0 ? f[0] : "";
    try {
      if (f.Length < 2) throw new PcFail("bad request");
      string op = D(f[1]);
      string result;
      switch (op) {
        case "fg": result = Foreground(); break;
        case "pw": Need(f, 3); result = PasswordFocused(D(f[2])) ? "1" : "0"; break;
        case "look": Need(f, 3); result = Look(D(f[2])); break;
        case "pwshown": Need(f, 3); result = PasswordShown(D(f[2])) ? "1" : "0"; break;
        case "shot": Need(f, 4); result = Shot(D(f[2]), int.Parse(D(f[3]))); break;
        case "point": Need(f, 3); result = Point(D(f[2])); break;
        case "click": Need(f, 5); Click(D(f[2]), int.Parse(D(f[3])), int.Parse(D(f[4]))); result = ""; break;
        case "type": Need(f, 4); TypeText(D(f[2]), D(f[3])); result = ""; break;
        case "key": Need(f, 4); Key(D(f[2]), D(f[3])); result = ""; break;
        case "open": Need(f, 3); result = Open(D(f[2])); break;
        default: throw new PcFail("bad request");
      }
      return id + " ok " + E(result);
    } catch (PcFail e) {
      return id + " err " + E(e.Message);
    } catch (Exception) {
      return id + " err " + E("The PC could not do that step.");
    }
  }

  static void Need(string[] f, int n) { if (f.Length < n) throw new PcFail("bad request"); }

  static string ExeOf(uint pid) {
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return null;
    try {
      StringBuilder sb = new StringBuilder(1024);
      int size = sb.Capacity;
      if (!QueryFullProcessImageName(h, 0, sb, ref size)) return null;
      string path = sb.ToString();
      int cut = path.LastIndexOfAny(new char[] { '\\', '/' });
      return cut >= 0 ? path.Substring(cut + 1) : path;
    } finally { CloseHandle(h); }
  }

  static string Foreground() {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero) return "";
    uint pid;
    GetWindowThreadProcessId(h, out pid);
    if (pid == 0) return "";
    string exe = ExeOf(pid);
    if (string.IsNullOrEmpty(exe)) return "";
    StringBuilder title = new StringBuilder(512);
    GetWindowText(h, title, title.Capacity);
    return h.ToInt64().ToString() + ":" + pid.ToString() + "\t" + exe + "\t" + title.ToString().Replace('\t', ' ').Replace('\n', ' ');
  }

  /** The window the gate checked, still in front; refused otherwise. */
  static IntPtr Ensure(string target, out uint pid) {
    string[] parts = target.Split(':');
    long hv; uint want;
    if (parts.Length != 2 || !long.TryParse(parts[0], out hv) || !uint.TryParse(parts[1], out want)) throw new PcFail("bad request");
    IntPtr h = new IntPtr(hv);
    uint now;
    GetWindowThreadProcessId(h, out now);
    if (GetForegroundWindow() != h || now != want) throw new PcFail("Another window came to the front, so nothing was done. Look again first.");
    pid = want;
    return h;
  }

  static bool PasswordFocused(string target) {
    uint pid;
    IntPtr h = Ensure(target, out pid);
    // Win32: the focused control of the window's thread, when it is an edit with the password style.
    GUITHREADINFO info = new GUITHREADINFO();
    info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    uint thread = GetWindowThreadProcessId(h, out pid);
    if (GetGUIThreadInfo(thread, ref info) && info.hwndFocus != IntPtr.Zero) {
      if ((GetWindowLong(info.hwndFocus, -16) & 0x20) != 0) {
        StringBuilder cls = new StringBuilder(256);
        GetClassName(info.hwndFocus, cls, cls.Capacity);
        if (cls.ToString().IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0) return true;
      }
      IntPtr ch;
      if (SendMessageTimeout(info.hwndFocus, 0x00D2, IntPtr.Zero, IntPtr.Zero, 0x2, 500, out ch) != IntPtr.Zero && ch != IntPtr.Zero) {
        StringBuilder cls = new StringBuilder(256);
        GetClassName(info.hwndFocus, cls, cls.Capacity);
        if (cls.ToString().IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0) return true;
      }
    }
    // UI Automation: browsers and modern apps. Any failure here means it cannot tell.
    IUIAutomationElement el = uia.GetFocusedElement();
    if (el == null) return false;
    object pw = el.GetCurrentPropertyValue(IsPassword);
    return pw is bool && (bool)pw;
  }

  /**
   * P4-B4: a password field anywhere in the window: a classic edit box with the password style,
   * or any element UI Automation marks as a password. A failure while looking means it cannot
   * tell, and so does a window too big to look through.
   */
  static bool PasswordShown(string target) {
    uint pid;
    IntPtr h = Ensure(target, out pid);
    if (Win32PasswordShown(h)) return true;
    IUIAutomationElement root = uia.ElementFromHandle(h);
    if (root == null) throw new PcFail("The window could not be checked.");
    IUIAutomationTreeWalker walker = uia.get_ControlViewWalker();
    int count = 0;
    bool found = AnyPassword(walker, root, 0, ref count);
    if (!found && count >= MaxScan) throw new PcFail("The window could not be checked.");
    return found;
  }

  static bool AnyPassword(IUIAutomationTreeWalker walker, IUIAutomationElement el, int depth, ref int count) {
    if (el == null || depth > MaxDepth || count >= MaxScan) return false;
    count++;
    if (depth > 0) {
      if (Flag(el, IsOffscreen)) return false;
      // Not Flag: a failure here must not read as "no password field".
      object pw = el.GetCurrentPropertyValue(IsPassword);
      if (pw is bool && (bool)pw) return true;
    }
    IUIAutomationElement child = walker.GetFirstChildElement(el);
    while (child != null && count < MaxScan) {
      if (AnyPassword(walker, child, depth + 1, ref count)) return true;
      child = walker.GetNextSiblingElement(child);
    }
    return false;
  }

  static bool Win32PasswordShown(IntPtr h) {
    bool found = false;
    EnumChildProc each = delegate(IntPtr c, IntPtr l) {
      if (!IsWindowVisible(c)) return true;
      StringBuilder cls = new StringBuilder(256);
      GetClassName(c, cls, cls.Capacity);
      if (cls.ToString().IndexOf("edit", StringComparison.OrdinalIgnoreCase) < 0) return true;
      IntPtr ch;
      if ((GetWindowLong(c, -16) & 0x20) != 0 || (SendMessageTimeout(c, 0x00D2, IntPtr.Zero, IntPtr.Zero, 0x2, 500, out ch) != IntPtr.Zero && ch != IntPtr.Zero)) {
        found = true;
        return false;
      }
      return true;
    };
    EnumChildWindows(h, each, IntPtr.Zero);
    GC.KeepAlive(each);
    return found;
  }

  static byte[] Png(Bitmap bitmap) {
    using (MemoryStream ms = new MemoryStream()) {
      bitmap.Save(ms, ImageFormat.Png);
      return ms.ToArray();
    }
  }

  /**
   * P4-B4: a picture of the checked window, in memory only: the picture's size, the window's size,
   * the PNG (at most maxSide pixels a side) and the words read from it at full size, or "-" when
   * they could not be read. The window must still be in front once the picture is taken. Every
   * buffer is cleared before this returns.
   */
  static string Shot(string target, int maxSide) {
    uint pid;
    IntPtr h = Ensure(target, out pid);
    RECT wr;
    if (!GetWindowRect(h, out wr)) throw new PcFail("The app's window could not be read.");
    int w = wr.Right - wr.Left, ht = wr.Bottom - wr.Top;
    if (w < 1 || ht < 1 || w > MaxWindowSide || ht > MaxWindowSide || maxSide < 1) throw new PcFail("The app's window could not be read.");
    byte[] full = null, small = null;
    try {
      int sw, sh;
      using (Bitmap bmp = new Bitmap(w, ht, PixelFormat.Format32bppArgb)) {
        using (Graphics g = Graphics.FromImage(bmp)) {
          IntPtr hdc = g.GetHdc();
          bool drawn;
          try { drawn = PrintWindow(h, hdc, 2); } finally { g.ReleaseHdc(hdc); }
          if (!drawn) g.CopyFromScreen(wr.Left, wr.Top, 0, 0, new Size(w, ht));
        }
        Ensure(target, out pid);
        double scale = Math.Min(1.0, Math.Min((double)maxSide / w, (double)maxSide / ht));
        sw = Math.Max(1, (int)Math.Floor(w * scale));
        sh = Math.Max(1, (int)Math.Floor(ht * scale));
        full = Png(bmp);
        if (sw == w && sh == ht) small = full;
        else using (Bitmap s = new Bitmap(bmp, new Size(sw, sh))) small = Png(s);
      }
      string words = null;
      if (Ocr != null) {
        try { words = Ocr(full); } catch (Exception) { words = null; }
      }
      return sw + " " + sh + " " + w + " " + ht + " " + Convert.ToBase64String(small) + " " + (words == null ? "-" : E(words));
    } finally {
      if (full != null) Array.Clear(full, 0, full.Length);
      if (small != null && small != full) Array.Clear(small, 0, small.Length);
    }
  }

  static string Str(IUIAutomationElement el, int prop) {
    try { object v = el.GetCurrentPropertyValue(prop); return v as string; } catch (Exception) { return null; }
  }
  static bool Flag(IUIAutomationElement el, int prop) {
    try { object v = el.GetCurrentPropertyValue(prop); return v is bool && (bool)v; } catch (Exception) { return false; }
  }
  static double[] Rect(IUIAutomationElement el) {
    try { object v = el.GetCurrentPropertyValue(BoundingRectangle); return v as double[]; } catch (Exception) { return null; }
  }
  static string Quote(string s, int max) {
    if (s == null) return "";
    s = s.Replace("\r", " ").Replace("\n", " ").Replace("\t", " ");
    if (s.Length > max) s = s.Substring(0, max) + "...";
    return "\"" + s.Replace("\"", "'") + "\"";
  }

  static string Look(string target) {
    uint pid;
    IntPtr h = Ensure(target, out pid);
    RECT wr;
    GetWindowRect(h, out wr);
    StringBuilder title = new StringBuilder(512);
    GetWindowText(h, title, title.Capacity);
    StringBuilder sb = new StringBuilder();
    sb.Append("Window ").Append(Quote(title.ToString(), 200)).Append(", ")
      .Append(wr.Right - wr.Left).Append("x").Append(wr.Bottom - wr.Top)
      .Append(". Points are pixels from the window's top left corner.\n");
    IUIAutomationElement root = uia.ElementFromHandle(h);
    IUIAutomationTreeWalker walker = uia.get_ControlViewWalker();
    int count = 0;
    Walk(walker, root, 0, wr, sb, ref count);
    if (count >= MaxNodes || sb.Length >= MaxLook) sb.Append("(cut short: more is on screen than one look holds)\n");
    string text = sb.ToString();
    return text.Length > MaxLook ? text.Substring(0, MaxLook) : text;
  }

  static void Walk(IUIAutomationTreeWalker walker, IUIAutomationElement el, int depth, RECT wr, StringBuilder sb, ref int count) {
    if (el == null || depth > MaxDepth || count >= MaxNodes || sb.Length >= MaxLook) return;
    bool offscreen = Flag(el, IsOffscreen);
    if (!offscreen && depth > 0) {
      count++;
      string kind = Str(el, LocalizedControlType);
      string name = Str(el, Name);
      double[] r = Rect(el);
      sb.Append(new string(' ', 2 * (depth - 1))).Append("- ").Append(string.IsNullOrEmpty(kind) ? "item" : kind);
      if (!string.IsNullOrEmpty(name)) sb.Append(' ').Append(Quote(name, 200));
      if (r != null && r.Length == 4 && r[2] > 0 && r[3] > 0) {
        sb.Append(" [").Append((int)(r[0] - wr.Left)).Append(',').Append((int)(r[1] - wr.Top)).Append(' ')
          .Append((int)r[2]).Append('x').Append((int)r[3]).Append(']');
      }
      if (Flag(el, IsPassword)) sb.Append(" (password field, its value is not read)");
      else {
        string value = Str(el, ValueValue);
        if (!string.IsNullOrEmpty(value) && value != name) sb.Append(" value ").Append(Quote(value, MaxValue));
      }
      if (Flag(el, HasKeyboardFocus)) sb.Append(" (focused)");
      object enabled = null;
      try { enabled = el.GetCurrentPropertyValue(IsEnabled); } catch (Exception) { }
      if (enabled is bool && !(bool)enabled) sb.Append(" (disabled)");
      sb.Append('\n');
    }
    if (offscreen && depth > 0) return;
    IUIAutomationElement child = null;
    try { child = walker.GetFirstChildElement(el); } catch (Exception) { }
    while (child != null && count < MaxNodes && sb.Length < MaxLook) {
      Walk(walker, child, depth + 1, wr, sb, ref count);
      IUIAutomationElement next = null;
      try { next = walker.GetNextSiblingElement(child); } catch (Exception) { }
      child = next;
    }
  }

  static string Cap(string s, int max) {
    if (s == null) return "";
    return s.Length > max ? s.Substring(0, max) : s;
  }

  /** The Win32 password style on the focused edit of a window's thread. */
  static bool Win32Password(IntPtr h) {
    GUITHREADINFO info = new GUITHREADINFO();
    info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
    uint pid;
    uint thread = GetWindowThreadProcessId(h, out pid);
    if (!GetGUIThreadInfo(thread, ref info) || info.hwndFocus == IntPtr.Zero) return false;
    StringBuilder cls = new StringBuilder(256);
    GetClassName(info.hwndFocus, cls, cls.Capacity);
    if (cls.ToString().IndexOf("edit", StringComparison.OrdinalIgnoreCase) < 0) return false;
    if ((GetWindowLong(info.hwndFocus, -16) & 0x20) != 0) return true;
    IntPtr ch;
    return SendMessageTimeout(info.hwndFocus, 0x00D2, IntPtr.Zero, IntPtr.Zero, 0x2, 500, out ch) != IntPtr.Zero && ch != IntPtr.Zero;
  }

  /**
   * The text selected in an element, through its text pattern; else, for a classic edit box that
   * has the focus in that window (and, when pointing, is the one under the pointer), through the
   * edit box itself. Empty when it has none. Password boxes never get here.
   */
  static string Selection(IUIAutomationElement el, IntPtr root, IntPtr pointed) {
    string viaUia = "";
    try {
      IUIAutomationTextPattern tp = el.GetCurrentPattern(TextPatternId) as IUIAutomationTextPattern;
      if (tp != null) {
        IUIAutomationTextRangeArray ranges = tp.GetSelection();
        if (ranges != null && ranges.get_Length() > 0) {
          IUIAutomationTextRange r = ranges.GetElement(0);
          if (r != null) viaUia = Cap(r.GetText(MaxPointText), MaxPointText);
        }
      }
    } catch (Exception) { viaUia = ""; }
    return viaUia.Length > 0 ? viaUia : EditSelection(root, pointed);
  }

  static string EditSelection(IntPtr root, IntPtr pointed) {
    try {
      GUITHREADINFO info = new GUITHREADINFO();
      info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
      uint pid;
      uint thread = GetWindowThreadProcessId(root, out pid);
      if (!GetGUIThreadInfo(thread, ref info) || info.hwndFocus == IntPtr.Zero) return "";
      IntPtr f = info.hwndFocus;
      if (pointed != IntPtr.Zero && pointed != f) return "";
      StringBuilder cls = new StringBuilder(256);
      GetClassName(f, cls, cls.Capacity);
      if (cls.ToString().IndexOf("edit", StringComparison.OrdinalIgnoreCase) < 0) return "";
      if ((GetWindowLong(f, -16) & 0x20) != 0 || Win32Password(root)) return "";
      int start, end;
      IntPtr packed;
      if (SendMessageTimeoutSel(f, 0x00B0, out start, out end, 0x2, 500, out packed) == IntPtr.Zero) return "";
      if (start == 0 && end == 0) {
        long v = packed.ToInt64();
        start = (int)(v & 0xFFFF);
        end = (int)((v >> 16) & 0xFFFF);
      }
      if (start < 0 || end <= start) return "";
      IntPtr lenR;
      if (SendMessageTimeout(f, 0x000E, IntPtr.Zero, IntPtr.Zero, 0x2, 500, out lenR) == IntPtr.Zero) return "";
      long len = lenR.ToInt64();
      if (len <= 0 || len > 1000000) return "";
      StringBuilder all = new StringBuilder((int)len + 1);
      IntPtr got;
      if (SendMessageTimeoutText(f, 0x000D, new IntPtr(len + 1), all, 0x2, 1000, out got) == IntPtr.Zero) return "";
      string text = all.ToString();
      if (end > text.Length) end = text.Length;
      if (start >= end) return "";
      return Cap(text.Substring(start, end - start), MaxPointText);
    } catch (Exception) { return ""; }
  }

  /**
   * P12-B2: what the person points at, a read only. "pointer" reads the element under the mouse,
   * "focus" the focused element of the window in front. Fields, each base64: the window
   * (hwnd:pid), program, title, control kind, name, value, selection, and 1 for a password field.
   * A password field gives only the first four and the flag: its name, value and selection are
   * never read. An element of another process than its window gives nothing.
   */
  static string Point(string mode) {
    IntPtr h;
    IntPtr pointed = IntPtr.Zero;
    IUIAutomationElement el;
    bool win32Password = false;
    if (mode == "pointer") {
      POINT p;
      if (!GetCursorPos(out p)) return "";
      h = WindowFromPoint(p);
      if (h == IntPtr.Zero) return "";
      pointed = h;
      h = GetAncestor(h, 2);
      UiaPoint up = new UiaPoint();
      up.X = p.X; up.Y = p.Y;
      el = uia.ElementFromPoint(up);
    } else if (mode == "focus") {
      h = GetForegroundWindow();
      if (h == IntPtr.Zero) return "";
      win32Password = Win32Password(h);
      el = uia.GetFocusedElement();
    } else throw new PcFail("bad request");
    if (h == IntPtr.Zero || el == null) return "";
    uint pid;
    GetWindowThreadProcessId(h, out pid);
    if (pid == 0) return "";
    object elPid = null;
    try { elPid = el.GetCurrentPropertyValue(ProcessId); } catch (Exception) { }
    if (!(elPid is int) || (uint)(int)elPid != pid) return "";
    string exe = ExeOf(pid);
    if (string.IsNullOrEmpty(exe)) return "";
    StringBuilder title = new StringBuilder(512);
    GetWindowText(h, title, title.Capacity);
    string kind = Cap(Str(el, LocalizedControlType), 64);
    string target = h.ToInt64().ToString() + ":" + pid.ToString();
    bool password = win32Password || Flag(el, IsPassword);
    if (password) {
      return string.Join(" ", new string[] { E(target), E(exe), E(title.ToString()), E(kind), E(""), E(""), E(""), E("1") });
    }
    string name = Cap(Str(el, Name), MaxPointName);
    string value = Cap(Str(el, ValueValue), MaxPointText);
    string selection = Selection(el, h, pointed);
    return string.Join(" ", new string[] { E(target), E(exe), E(title.ToString()), E(kind), E(name), E(value), E(selection), E("0") });
  }

  static void Send(INPUT[] inputs) {
    if (inputs.Length == 0) return;
    uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    if (sent != inputs.Length) throw new PcFail("Windows did not take the input. The app may be running as administrator.");
  }

  static INPUT Mouse(uint flags) {
    INPUT i = new INPUT();
    i.type = 0;
    i.u.mi.dwFlags = flags;
    return i;
  }

  static void Click(string target, int x, int y) {
    uint pid;
    IntPtr h = Ensure(target, out pid);
    RECT wr;
    if (!GetWindowRect(h, out wr)) throw new PcFail("The app's window could not be read.");
    POINT p = new POINT();
    p.X = wr.Left + x;
    p.Y = wr.Top + y;
    if (p.X >= wr.Right || p.Y >= wr.Bottom) throw new PcFail("That point is outside the app's window. Look again for where to click.");
    IntPtr at = WindowFromPoint(p);
    uint atPid = 0;
    if (at != IntPtr.Zero) GetWindowThreadProcessId(GetAncestor(at, 2), out atPid);
    if (atPid != pid) throw new PcFail("Another window covers that point, so nothing was clicked.");
    if (!SetCursorPos(p.X, p.Y)) throw new PcFail("The pointer could not be moved there.");
    Send(new INPUT[] { Mouse(0x0002), Mouse(0x0004) });
  }

  static INPUT Key(ushort vk, ushort scan, uint flags) {
    INPUT i = new INPUT();
    i.type = 1;
    i.u.ki.wVk = vk;
    i.u.ki.wScan = scan;
    i.u.ki.dwFlags = flags;
    return i;
  }

  static void TypeText(string target, string text) {
    uint pid;
    Ensure(target, out pid);
    List<INPUT> batch = new List<INPUT>();
    for (int n = 0; n < text.Length; n++) {
      char c = text[n];
      if (c == '\r') continue;
      if (c == '\n') { batch.Add(Key(0x0D, 0, 0)); batch.Add(Key(0x0D, 0, 2)); }
      else if (c == '\t') { batch.Add(Key(0x09, 0, 0)); batch.Add(Key(0x09, 0, 2)); }
      else { batch.Add(Key(0, c, 4)); batch.Add(Key(0, c, 4 | 2)); }
      if (batch.Count >= Batch * 2) {
        Send(batch.ToArray());
        batch.Clear();
        Ensure(target, out pid);
      }
    }
    Send(batch.ToArray());
    // SendInput only queues the keys; give the app a moment to take them, so a look right after
    // sees the text. Waiting longer than this would only slow every step down.
    System.Threading.Thread.Sleep(Math.Min(100 + 2 * text.Length, 1000));
  }

  static readonly System.Text.RegularExpressions.Regex ExeName = new System.Text.RegularExpressions.Regex(@"^[A-Za-z0-9][A-Za-z0-9._ -]{0,95}\.exe$");

  /** Visible top-level windows with a title whose program file is this one. */
  static List<IntPtr> WindowsOf(string exe) {
    List<IntPtr> found = new List<IntPtr>();
    Dictionary<uint, bool> match = new Dictionary<uint, bool>();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
      StringBuilder t = new StringBuilder(4);
      if (GetWindowText(h, t, t.Capacity) == 0) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      bool same;
      if (!match.TryGetValue(pid, out same)) {
        string e = ExeOf(pid);
        same = e != null && string.Equals(e, exe, StringComparison.OrdinalIgnoreCase);
        match[pid] = same;
      }
      if (same) found.Add(h);
      return true;
    }, IntPtr.Zero);
    return found;
  }

  /** P4-Q1: start a program by its bare file name and bring its window to the front. */
  static string Open(string exe) {
    if (!ExeName.IsMatch(exe)) throw new PcFail("bad request");
    HashSet<long> before = new HashSet<long>();
    foreach (IntPtr h in WindowsOf(exe)) before.Add(h.ToInt64());
    try {
      System.Diagnostics.ProcessStartInfo info = new System.Diagnostics.ProcessStartInfo(exe);
      info.UseShellExecute = true;
      info.WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
      System.Diagnostics.Process started = System.Diagnostics.Process.Start(info);
      if (started != null) started.Dispose();
    } catch (Exception) {
      throw new PcFail(exe + " could not be opened on this PC.");
    }
    // A new window first; an app that keeps one window (or opens a tab in it) shows the old one.
    IntPtr target = IntPtr.Zero;
    DateTime fresh = DateTime.UtcNow.AddSeconds(6), until = DateTime.UtcNow.AddSeconds(15);
    while (target == IntPtr.Zero && DateTime.UtcNow < until) {
      List<IntPtr> now = WindowsOf(exe);
      foreach (IntPtr h in now) if (!before.Contains(h.ToInt64())) { target = h; break; }
      if (target == IntPtr.Zero && now.Count > 0 && DateTime.UtcNow > fresh) target = now[0];
      if (target == IntPtr.Zero) System.Threading.Thread.Sleep(150);
    }
    if (target == IntPtr.Zero) return Foreground();
    for (int n = 0; n < 15 && GetForegroundWindow() != target; n++) {
      if (IsIconic(target)) ShowWindow(target, 9);
      if (!SetForegroundWindow(target)) {
        // Windows lets a process that just sent input move the focus: a bare Alt press and release.
        Send(new INPUT[] { Key(0x12, 0, 0), Key(0x12, 0, 2) });
        SetForegroundWindow(target);
      }
      System.Threading.Thread.Sleep(200);
    }
    return Foreground();
  }

  static bool Extended(int vk) { return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E; }

  static void Key(string target, string codes) {
    uint pid;
    Ensure(target, out pid);
    string[] parts = codes.Split(',');
    List<int> vks = new List<int>();
    foreach (string s in parts) {
      int v;
      if (!int.TryParse(s, out v) || v <= 0 || v > 0xFE || v == 0x5B || v == 0x5C) throw new PcFail("bad request");
      vks.Add(v);
    }
    if (vks.Count == 0) throw new PcFail("bad request");
    List<INPUT> seq = new List<INPUT>();
    foreach (int v in vks) seq.Add(Key((ushort)v, 0, Extended(v) ? 1u : 0u));
    for (int n = vks.Count - 1; n >= 0; n--) seq.Add(Key((ushort)vks[n], 0, (Extended(vks[n]) ? 1u : 0u) | 2u));
    Send(seq.ToArray());
  }
}
}
`;

/**
 * P4-B4: Windows' own text recognition (Windows.Media.Ocr, on every Windows 10 and 11, nothing to
 * install) for the words in a picture, in up to three of the languages this PC has. It works on
 * the picture in memory. When any of it is missing, the helper has no Ocr and the gate keeps no
 * picture; a failure while reading gives no words, with the same result.
 */
const OCR_SETUP = [
  'try {',
  '  Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]',
  '  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]',
  "  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1",
  '  $engines = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Select-Object -First 3 | ForEach-Object { [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($_) } | Where-Object { $null -ne $_ })',
  '  if ($null -ne $asTask -and $engines.Count -gt 0) {',
  '    [Majarra.Pc.Driver]::Ocr = [Func[byte[], string]]({',
  '      param([byte[]] $png)',
  '      $ms = [System.IO.MemoryStream]::new($png)',
  '      try {',
  '        $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)',
  '        $t = $asTask.MakeGenericMethod([Windows.Graphics.Imaging.BitmapDecoder]).Invoke($null, @([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)))',
  "        if (-not $t.Wait(10000)) { throw 'ocr' }",
  '        $decoder = $t.Result',
  '        $t = $asTask.MakeGenericMethod([Windows.Graphics.Imaging.SoftwareBitmap]).Invoke($null, @($decoder.GetSoftwareBitmapAsync()))',
  "        if (-not $t.Wait(10000)) { throw 'ocr' }",
  '        $bitmap = $t.Result',
  '        $texts = [System.Collections.Generic.List[string]]::new()',
  '        try {',
  '          foreach ($engine in $engines) {',
  '            $t = $asTask.MakeGenericMethod([Windows.Media.Ocr.OcrResult]).Invoke($null, @($engine.RecognizeAsync($bitmap)))',
  "            if (-not $t.Wait(10000)) { throw 'ocr' }",
  '            $texts.Add($t.Result.Text)',
  '          }',
  '        } finally { $bitmap.Dispose() }',
  '        [string]::Join([string][char]10, $texts.ToArray())',
  '      } finally { $ms.Dispose() }',
  '    }.GetNewClosure())',
  '  }',
  '} catch { }',
];

/**
 * The script Windows PowerShell runs: compile the helper, say `ready`, then answer one line at a
 * time until Node closes the pipe.
 */
export function helperScript(): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$source = @'\n${CSHARP_SOURCE}\n'@`,
    'Add-Type -TypeDefinition $source -Language CSharp -ReferencedAssemblies System.Drawing',
    '[Majarra.Pc.Driver]::Init()',
    ...OCR_SETUP,
    "[Console]::Out.WriteLine('ready')",
    '[Console]::Out.Flush()',
    'while ($true) {',
    '  $line = [Console]::In.ReadLine()',
    '  if ($null -eq $line) { break }',
    '  [Console]::Out.WriteLine([Majarra.Pc.Driver]::Handle($line))',
    '  [Console]::Out.Flush()',
    '}',
    '',
  ].join('\r\n');
}
