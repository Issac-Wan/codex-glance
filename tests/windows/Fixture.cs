// A standalone disposable Windows application for Restart Manager tests.
// No files, no Codex or session data, no user interaction.
using System;
using System.Drawing;
using System.Windows.Forms;

sealed class Fixture : Form
{
    readonly bool veto;
    readonly Timer expire = new Timer { Interval = 25000 };
    Fixture(bool refuse)
    {
        veto = refuse;
        Text = "Glance test fixture";
        // Keep this a top-level window so Restart Manager classifies it as
        // a GUI app, just like the desktop client. Never claim focus.
        ShowInTaskbar = true;
        StartPosition = FormStartPosition.Manual;
        Bounds = new Rectangle(-3000, -3000, 200, 120);
        expire.Tick += delegate { Close(); };
        expire.Start();
    }

    protected override bool ShowWithoutActivation { get { return true; } }
    protected override void WndProc(ref Message msg)
    {
        if (msg.Msg == 0x11) // WM_QUERYENDSESSION
        {
            msg.Result = veto ? IntPtr.Zero : new IntPtr(1);
            return;
        }
        if (msg.Msg == 0x16 && msg.WParam != IntPtr.Zero) // WM_ENDSESSION
        {
            Application.ExitThread();
            return;
        }
        base.WndProc(ref msg);
    }

    [STAThread]
    static void Main(string[] args) { Application.Run(new Fixture(args.Length == 1 && args[0] == "veto")); }
}
