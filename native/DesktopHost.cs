using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Threading;

// A small out-of-process Win32 bridge. Explicit file-drawer icon leases are reversible.
internal static class DesktopHost
{
    private delegate bool EnumProc(IntPtr window, IntPtr parameter);
    private delegate bool MonitorProc(IntPtr monitor,IntPtr dc,IntPtr rect,IntPtr data);
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] private struct MonitorInfo { public int Size; public Rect Monitor, Work; public uint Flags; }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc callback, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr parameter);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder value, int max);
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr window,uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetParent(IntPtr child, IntPtr parent);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] private static extern IntPtr GetWindowLongPtr(IntPtr window, int index);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)] private static extern IntPtr SetWindowLongPtr(IntPtr window, int index, IntPtr value);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern bool ScreenToClient(IntPtr window, ref Point point);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] private static extern bool RedrawWindow(IntPtr window, IntPtr rect, IntPtr region, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern IntPtr GetWindowDpiAwarenessContext(IntPtr window);
    [DllImport("kernel32.dll")] private static extern void SetLastError(uint error);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromPoint(Point point, uint flags);
    [DllImport("user32.dll")] private static extern bool EnumDisplayMonitors(IntPtr dc,IntPtr clip,MonitorProc callback,IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll")] private static extern int SetWindowRgn(IntPtr window, IntPtr region, bool redraw);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int ellipseWidth, int ellipseHeight);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr obj);

    private static double Scale(IntPtr window, string[] args, int index) {
        return args.Length > index ? double.Parse(args[index], System.Globalization.CultureInfo.InvariantCulture) : GetDpiForWindow(window) / 96.0;
    }

    // Floating and directly clickable desktop cards both need a matching HWND silhouette.
    private static void ClipWidget(IntPtr window, int width, int height, double scale) {
        int diameter = Math.Max(1, Math.Min(Math.Min(width, height), (int)Math.Round(40 * scale)));
        var region = CreateRoundRectRgn(0, 0, width + 1, height + 1, diameter, diameter);
        if (region == IntPtr.Zero) throw new InvalidOperationException("Could not create widget outline.");
        if (SetWindowRgn(window, region, true) == 0) {
            DeleteObject(region); // On success the region belongs to Windows.
            throw new InvalidOperationException("Could not apply widget outline.");
        }
    }

    private static string ClassName(IntPtr window) { var value = new StringBuilder(256); GetClassName(window, value, value.Capacity); return value.ToString(); }
    // Only our drawer HWND is placed in the desktop FolderView. File Explorer windows
    // also have a DefView, so validate both its root and Explorer's PID before attaching.
    private static bool DesktopIconView(IntPtr view) {
        if(view==IntPtr.Zero || ClassName(view)!="SHELLDLL_DefView")return false;
        var root=GetAncestor(view,2);var shell=GetShellWindow();uint s,v,r;
        return shell!=IntPtr.Zero && (root==shell || ClassName(root)=="WorkerW") && GetWindowThreadProcessId(shell,out s)!=0 &&
            GetWindowThreadProcessId(root,out r)!=0 && GetWindowThreadProcessId(view,out v)!=0 && s==r && s==v;
    }
    private static bool FitsView(IntPtr view,int x,int y,int w,int h) {
        Rect r;if(!DesktopIconView(view) || !IsWindowVisible(view) || !GetWindowRect(view,out r) || x<r.Left || y<r.Top || x+w>r.Right || y+h>r.Bottom)return false;
        // A child cannot be dragged beyond its parent. Use the icon view's host
        // instead when the view doesn't span every monitor's usable desktop.
        bool fits=true;bool ok=EnumDisplayMonitors(IntPtr.Zero,IntPtr.Zero,delegate(IntPtr m,IntPtr dc,IntPtr rect,IntPtr data){
            var info=new MonitorInfo{Size=Marshal.SizeOf(typeof(MonitorInfo))};
            fits=GetMonitorInfo(m,ref info) && info.Work.Left>=r.Left && info.Work.Top>=r.Top && info.Work.Right<=r.Right && info.Work.Bottom<=r.Bottom;return fits;
        },IntPtr.Zero);return ok && fits;
    }
    private static object Describe(IntPtr window)
    {
        Rect rect; GetWindowRect(window, out rect);
        uint pid; GetWindowThreadProcessId(window, out pid);
        int cloaked; DwmGetWindowAttribute(window, 14, out cloaked, 4);
        return new { handle = window.ToInt64().ToString(), parent = GetParent(window).ToInt64().ToString(), className = ClassName(window), visible = IsWindowVisible(window), minimized = IsIconic(window), pid = pid,
            child = (GetWindowLongPtr(window, -16).ToInt64() & 0x40000000L) != 0,
            dpi = GetDpiForWindow(window),
            topmost = (GetWindowLongPtr(window, -20).ToInt64() & 0x00000008L) != 0, cloaked = cloaked != 0,
            bounds = new { x = rect.Left, y = rect.Top, width = rect.Right - rect.Left, height = rect.Bottom - rect.Top } };
    }

    private static IntPtr[] Locate(bool create)
    {
        var progman = FindWindow("Progman", null);
        if (progman == IntPtr.Zero) throw new InvalidOperationException("Windows Explorer desktop is not available.");
        IntPtr iconHost = IntPtr.Zero, view = IntPtr.Zero, wallpaperHost = IntPtr.Zero;
        EnumWindows(delegate(IntPtr window, IntPtr parameter) {
            var candidate = FindWindowEx(window, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (DesktopIconView(candidate)) { iconHost = window; view = candidate; return false; }
            return true;
        }, IntPtr.Zero);
        if (iconHost == IntPtr.Zero) throw new InvalidOperationException("The desktop icon host is not available.");
        // Windows 11 24H2+ can keep WorkerW inside Progman. Older shells use a sibling WorkerW.
        wallpaperHost = FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
        if (wallpaperHost == IntPtr.Zero) wallpaperHost = FindWindowEx(IntPtr.Zero, iconHost, "WorkerW", null);
        if (wallpaperHost == IntPtr.Zero && create)
        {
            IntPtr result;
            // Sending this on every attachment destroys/replaces WorkerW on recent Windows 11.
            // Only request creation when the desktop has no wallpaper host yet.
            SendMessageTimeout(progman, 0x052C, new IntPtr(0xD), IntPtr.Zero, 2, 1500, out result);
            SendMessageTimeout(progman, 0x052C, new IntPtr(0xD), new IntPtr(1), 2, 1500, out result);
            var created = Locate(false);
            if (created[3] == IntPtr.Zero)
            {
                SendMessageTimeout(progman, 0x052C, IntPtr.Zero, IntPtr.Zero, 2, 1500, out result);
                created = Locate(false);
            }
            return created;
        }
        return new[] { progman, iconHost, view, wallpaperHost };
    }

    private static IntPtr OwnedWindow(string value, string owner)
    {
        var window = new IntPtr(long.Parse(value));
        uint pid; GetWindowThreadProcessId(window, out pid);
        if (!IsWindow(window) || pid != uint.Parse(owner)) throw new InvalidOperationException("Window does not belong to the requesting application.");
        SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(window));
        return window;
    }

    private static void AttachTo(IntPtr window,IntPtr parent) {
        if(parent==IntPtr.Zero)throw new InvalidOperationException("Desktop host is unavailable.");
        SetLastError(0);var previous=SetParent(window,parent);int error=Marshal.GetLastWin32Error();
        if(previous==IntPtr.Zero && error!=0)throw new Win32Exception(error);
        if(GetParent(window)!=parent)throw new InvalidOperationException("Desktop attachment did not succeed.");
    }

    private static void CheckSize(int width, int height) {
        if (width < 1 || height < 1 || width > 32000 || height > 32000) throw new ArgumentException("Invalid window size.");
    }
    private static void Place(IntPtr window, IntPtr parent, int x, int y, int width, int height, bool bottom)
    {
        var point = new Point { X = x, Y = y };
        CheckSize(width, height);
        if (bottom)
        {
            // DIP rounding at 125/150% scaling otherwise leaves a one-pixel seam between displays.
            var monitor = MonitorFromPoint(new Point { X = point.X + width / 2, Y = point.Y + height / 2 }, 2);
            var info = new MonitorInfo { Size = Marshal.SizeOf(typeof(MonitorInfo)) };
            if (GetMonitorInfo(monitor, ref info)) { point.X = info.Monitor.Left; point.Y = info.Monitor.Top; width = info.Monitor.Right - info.Monitor.Left; height = info.Monitor.Bottom - info.Monitor.Top; }
        }
        if (parent != IntPtr.Zero) ScreenToClient(parent, ref point);
        // On a raised desktop the widget shares a parent with the icon view. Keep
        // it immediately *behind* that view, including on pin/unpin and reflow.
        var after = !bottom && parent != IntPtr.Zero ? FindWindowEx(parent, IntPtr.Zero, "SHELLDLL_DefView", null) : IntPtr.Zero;
        if (!SetWindowPos(window, after, point.X, point.Y, width, height, 0x0010 | 0x0020 | 0x0040)) throw new Win32Exception();
    }

    private static IntPtr Dock(IntPtr window, IntPtr[] hosts, string layer, int x, int y, int w, int h, double scale) {
        CheckSize(w,h);
        bool background=layer=="wallpaper", direct=layer=="drawer" && FitsView(hosts[2],x,y,w,h);
        // Interactive cards need the input-capable icon host, not the disabled wallpaper WorkerW.
        var parent=background ? hosts[3] : direct ? hosts[2] : hosts[1];
        if(parent==IntPtr.Zero)throw new InvalidOperationException("Desktop host is unavailable.");
        ShowWindow(window,0);
        var style=GetWindowLongPtr(window,-16).ToInt64();
        var extended=GetWindowLongPtr(window,-20).ToInt64();
        SetWindowPos(window,new IntPtr(-2),0,0,0,0,0x0010|0x0001|0x0002);
        SetWindowLongPtr(window,-16,new IntPtr((style & ~0x80000000L) | 0x40000000L));
        SetWindowLongPtr(window,-20,new IntPtr((extended & ~0x00040000L) | 0x00000080L));
        if(direct)try {AttachTo(window,parent);ClipWidget(window,w,h,scale);}
        catch(SystemException){direct=false;parent=hosts[1];}
        if(!direct){AttachTo(window,parent);SetWindowRgn(window,IntPtr.Zero,false);}
        Place(window,parent,x,y,w,h,background);
        if(GetParent(window)!=parent)throw new InvalidOperationException("Desktop attachment did not succeed.");
        RedrawWindow(parent,IntPtr.Zero,IntPtr.Zero,0x0001|0x0080);
        return parent;
    }

    private static void Float(IntPtr window, int x, int y, int w, int h, double scale) {
        CheckSize(w,h);
        ShowWindow(window,0);
        SetLastError(0); var parent=SetParent(window,IntPtr.Zero); int error=Marshal.GetLastWin32Error();
        if(parent==IntPtr.Zero && error!=0)throw new Win32Exception(error);
        var style=GetWindowLongPtr(window,-16).ToInt64();
        SetWindowLongPtr(window,-16,new IntPtr((style & ~0x40000000L) | 0x80000000L));
        if(GetParent(window)!=IntPtr.Zero)throw new InvalidOperationException("Could not detach widget.");
        ClipWidget(window,w,h,scale);
        // Reveal only at the saved floating bounds, never at the former child coordinates.
        if(!SetWindowPos(window,new IntPtr(-1),x,y,w,h,0x0010|0x0020|0x0040))throw new Win32Exception();
    }

    private static void ChangeWidgetLayer(DesktopInputBridge.Command c, string owner) {
        if((c.layer!="floating" && c.layer!="drawer" && c.layer!="widget") || !(c.scale>0 && c.scale<=12))throw new ArgumentException("Invalid widget layer.");
        var previous=SetThreadDpiAwarenessContext(new IntPtr(-4));
        try {
            var window=OwnedWindow(c.handle,owner);
            if(c.layer=="floating")Float(window,c.x,c.y,c.width,c.height,c.scale);
            else Dock(window,Locate(false),c.layer,c.x,c.y,c.width,c.height,c.scale);
        } finally { if(previous!=IntPtr.Zero)SetThreadDpiAwarenessContext(previous); }
    }

    private static object Run(string[] args)
    {
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        if (args.Length > 0 && args[0] == "drawer-files") return DesktopDrawer.Files(args);
        if (args.Length == 1 && args[0] == "drawer-artwork") return DrawerArtwork.Batch();
        if (args.Length > 0 && (args[0] == "drawer-lease" || args[0] == "drawer-recover")) return DesktopDrawer.Lease(args);
        if (args.Length == 0 || args[0] == "probe")
        {
            var windows = new List<object>();
            EnumWindows(delegate(IntPtr window, IntPtr parameter) {
                var cls = ClassName(window);
                if (cls == "Progman" || cls == "WorkerW")
                {
                    windows.Add(Describe(window));
                    EnumChildWindows(window, delegate(IntPtr child, IntPtr unused) { windows.Add(Describe(child)); return true; }, IntPtr.Zero);
                }
                return true;
            }, IntPtr.Zero);
            return new { windows = windows };
        }
        if (args[0] == "inspect")
        {
            var window = new IntPtr(long.Parse(args[1]));
            return new { exists = IsWindow(window), window = IsWindow(window) ? Describe(window) : null };
        }
        if (args[0] == "attach")
        {
            if (args.Length != 8 && args.Length != 9) throw new ArgumentException("attach requires handle owner layer x y width height [scale]");
            var window = OwnedWindow(args[1], args[2]);
            var hosts = Locate(true);
            var parent=Dock(window,hosts,args[3],int.Parse(args[4]),int.Parse(args[5]),int.Parse(args[6]),int.Parse(args[7]),Scale(window,args,8));
            return new { attached = true, layer = args[3], window = Describe(window), host = Describe(parent), iconView = Describe(hosts[2]) };
        }
        if (args[0] == "position")
        {
            var window = OwnedWindow(args[1], args[2]);
            var parent = GetParent(window);
            Place(window,parent,int.Parse(args[3]),int.Parse(args[4]),int.Parse(args[5]),int.Parse(args[6]),false);
            if (parent == IntPtr.Zero || DesktopIconView(parent)) ClipWidget(window, int.Parse(args[5]), int.Parse(args[6]), Scale(window, args, 7));
            return Describe(window);
        }
        if (args[0] == "outline")
        {
            var window = OwnedWindow(args[1], args[2]);
            Rect rect;
            var parent=GetParent(window);
            if ((parent==IntPtr.Zero || DesktopIconView(parent)) && GetWindowRect(window, out rect))
                ClipWidget(window, rect.Right - rect.Left, rect.Bottom - rect.Top, Scale(window, args, 3));
            return Describe(window);
        }
        if (args[0] == "topmost")
        {
            var window = OwnedWindow(args[1], args[2]);
            Rect rect; GetWindowRect(window, out rect);
            Float(window,rect.Left,rect.Top,rect.Right-rect.Left,rect.Bottom-rect.Top,Scale(window,args,3));
            return Describe(window);
        }
        if (args[0] == "route-check") return DesktopInputBridge.CheckRoute(args[1], uint.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4]));
        if (args[0] == "focus") return new { focused = DesktopInputBridge.FocusWindow(OwnedWindow(args[1], args[2])) };
        if (args[0] == "arrange")
        {
            var window = OwnedWindow(args[1], args[2]);
            SetThreadDpiAwarenessContext(new IntPtr(-4)); // Pipe coordinates are physical screen pixels.
            var parent = GetParent(window);
            bool direct=parent==IntPtr.Zero || DesktopIconView(parent);
            int lastWidth = 0, lastHeight = 0; double lastScale = 0; bool released = false;
            string line;
            while ((line = Console.ReadLine()) != null && IsWindow(window) && GetParent(window) == parent) {
                if (line != ".") {
                    var fields = line.Split(' '); if (fields.Length != 5) throw new ArgumentException("Invalid placement.");
                    var point = new Point { X = int.Parse(fields[0]), Y = int.Parse(fields[1]) };
                    int w = int.Parse(fields[2]), h = int.Parse(fields[3]);
                    double scale = double.Parse(fields[4], System.Globalization.CultureInfo.InvariantCulture);
                    if (w < 1 || h < 1 || w > 32000 || h > 32000 || !(scale > 0 && scale <= 12)) throw new ArgumentException("Invalid size.");
                    if (direct && (w != lastWidth || h != lastHeight || scale != lastScale)) ClipWidget(window, w, h, scale);
                    if (parent != IntPtr.Zero) ScreenToClient(parent, ref point);
                    if (!SetWindowPos(window, IntPtr.Zero, point.X, point.Y, w, h, 0x0010 | 0x0004)) throw new Win32Exception();
                    lastWidth = w; lastHeight = h; lastScale = scale;
                }
                bool cancel = (GetAsyncKeyState(27) & 0x8000) != 0;
                // Embedded clicks are consumed and routed by DesktopInputBridge. Their
                // mouse-up packet, not the foreground application's button state, ends a drag.
                if (!released && (cancel || (parent == IntPtr.Zero && (GetAsyncKeyState(1) & 0x8000) == 0))) {
                    released = true; Console.WriteLine(cancel ? "cancel" : "release"); Console.Out.Flush();
                }
            }
            return new { arranged = true };
        }
        if (args[0] == "refresh")
        {
            var hosts = Locate(false);
            RedrawWindow(hosts[0], IntPtr.Zero, IntPtr.Zero, 0x0001 | 0x0080 | 0x0400);
            RedrawWindow(hosts[1], IntPtr.Zero, IntPtr.Zero, 0x0001 | 0x0080 | 0x0400);
            return new { refreshed = true };
        }
        if (args[0] == "show-desktop" || args[0] == "restore-desktop" || args[0] == "toggle-desktop")
        {
            var shellType = Type.GetTypeFromProgID("Shell.Application");
            var shell = Activator.CreateInstance(shellType);
            try { shellType.InvokeMember(args[0] == "show-desktop" ? "MinimizeAll" : args[0] == "restore-desktop" ? "UndoMinimizeAll" : "ToggleDesktop", System.Reflection.BindingFlags.InvokeMethod, null, shell, null); }
            finally { Marshal.ReleaseComObject(shell); }
            return new { shown = true };
        }
        throw new ArgumentException("Unknown command.");
    }

    [STAThread]
    public static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            if(args.Length==2 && args[0]=="drawer-menu-host"){SetThreadDpiAwarenessContext(new IntPtr(-4));return DrawerContextMenu.Run(uint.Parse(args[1]));}
            if (args.Length > 0 && args[0] == "bridge") return DesktopInputBridge.Run(uint.Parse(args[1]), c=>ChangeWidgetLayer(c,args[1]));
            Console.WriteLine(new JavaScriptSerializer().Serialize(Run(args)));return 0;
        }
        catch (Exception error) { Console.Error.WriteLine(error.Message); return 1; }
    }
}
