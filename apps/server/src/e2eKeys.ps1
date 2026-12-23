# Real key events through the Windows input queue. One command per line on stdin, one answer per line.
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class K {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint c, uint t);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static void D(byte v) { keybd_event(v, (byte)MapVirtualKey(v, 0), 0, UIntPtr.Zero); }
  public static void U(byte v) { keybd_event(v, (byte)MapVirtualKey(v, 0), 2, UIntPtr.Zero); }
  public static string Fg() { var h = GetForegroundWindow(); var s = new StringBuilder(200); GetWindowText(h, s, 200); uint p; GetWindowThreadProcessId(h, out p); return p + " " + h + " " + s; }
}
"@
Add-Type -AssemblyName System.Windows.Forms
[Console]::Out.WriteLine("ready"); [Console]::Out.Flush()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $a = $line.Split(' ', 2); $v = if ($a.Length -gt 1) { $a[1] } else { '' }
    switch ($a[0]) {
      # combo <mods,...> <vk> <repeats while held> <times> <gap ms>
      'combo' { $p = $v.Split(' '); $m = @($p[0].Split(',') | % { [byte]$_ }); $k = [byte]$p[1]
        for ($t = 0; $t -lt [int]$p[3]; $t++) { $m | % { [K]::D($_) }; Start-Sleep -Milliseconds 20; [K]::D($k); for ($i = 0; $i -lt [int]$p[2]; $i++) { Start-Sleep -Milliseconds 40; [K]::D($k) }; [K]::U($k); $m | % { [K]::U($_) }; Start-Sleep -Milliseconds ([int]$p[4]) } }
      'type' { [System.Windows.Forms.SendKeys]::SendWait($v) }
      'front' { if ([K]::GetForegroundWindow() -ne [IntPtr][long]$v) { [K]::D(135); [K]::U(135) }; [void][K]::SetForegroundWindow([IntPtr][long]$v); Start-Sleep -Milliseconds 300 }
    }
    [Console]::Out.WriteLine("ok " + [K]::Fg())
  } catch { [Console]::Out.WriteLine("error " + $_) }
  [Console]::Out.Flush()
}
