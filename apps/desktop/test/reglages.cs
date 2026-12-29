// Petite application d'essai : onglets, liste, case, champ, mot de passe, curseur et boîte de dialogue.
using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

static class Essai {
  [STAThread] static void Main(string[] args) {
    var f = new Form { Text = "Essai Aira", ClientSize = new Size(520, 380), StartPosition = FormStartPosition.CenterScreen };
    var tabs = new TabControl { Dock = DockStyle.Fill };
    var home = new TabPage("Accueil"); var audio = new TabPage("Audio");
    tabs.TabPages.Add(home); tabs.TabPages.Add(audio);
    f.Controls.Add(tabs);
    home.Controls.Add(new Label { Text = "Rien à régler ici", Location = new Point(20, 20), AutoSize = true });
    var mic = new ComboBox { AccessibleName = "Micro", DropDownStyle = ComboBoxStyle.DropDownList, Location = new Point(20, 20), Width = 200 };
    for (int i = 1; i < 40; i++) mic.Items.Add("Entrée " + i);
    mic.Items.Add("Casque"); mic.SelectedIndex = 0;
    var echo = new CheckBox { Text = "Réduction du bruit", Location = new Point(20, 60), Width = 200 };
    var name = new TextBox { AccessibleName = "Nom affiché", Text = "Ancien", Location = new Point(20, 100), Width = 200 };
    var secret = new TextBox { AccessibleName = "Code", Text = "secret-42", UseSystemPasswordChar = true, Location = new Point(20, 140), Width = 200 };
    var more = new Button { Text = "Avancé…", Location = new Point(20, 180), Width = 120 };
    var drawn = new Panel { Location = new Point(300, 20), Size = new Size(120, 60), BackColor = Color.SteelBlue };
    var said = new Label { Text = "Zone non cliquée", Location = new Point(300, 100), AutoSize = true };
    drawn.Click += (s, e) => said.Text = "Zone cliquée";
    more.Click += (s, e) => {
      using (var d = new Form { Text = "Options avancées", ClientSize = new Size(300, 120), StartPosition = FormStartPosition.CenterParent }) {
        var close = new Button { Text = "Annuler", Location = new Point(20, 60), DialogResult = DialogResult.Cancel };
        d.Controls.Add(new Label { Text = "Tampon : 512", Location = new Point(20, 20), AutoSize = true });
        d.Controls.Add(close);
        d.ShowDialog(f);
      }
    };
    audio.Controls.AddRange(new Control[] { mic, echo, name, secret, more, drawn, said });
    Action save = () => File.WriteAllText(args[0], mic.Text + "|" + echo.Checked + "|" + name.Text + "|" + secret.Text, new System.Text.UTF8Encoding(false));
    mic.SelectedIndexChanged += (s, e) => save(); echo.CheckedChanged += (s, e) => save(); name.TextChanged += (s, e) => save(); secret.TextChanged += (s, e) => save();
    Application.Run(f);
  }
}
