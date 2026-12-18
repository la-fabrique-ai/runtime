// Throwaway trial (T-54.1), not part of the console: can a program started by `exec` stay alive after
// `exec` has returned? Two ways to start one, each a child that writes a beat to a private folder
// every 2 s for 60 s. The page shows how long `exec` took to return and whether the beat goes on.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, props, readTextFile, checking } from "herdr";

type Way = "plain" | "nohup";

// The child: its input and outputs are closed, so `exec` has nothing to wait for.
const CHILD = 'i=0; while [ "$i" -lt 30 ]; do date +%s > "$D/beat-$W"; i=$((i+1)); sleep 2; done';
const COMMAND: Record<Way, string> = {
  plain: `W=plain D="$1"; export W D; sh -c '${CHILD}' </dev/null >/dev/null 2>&1 & echo ok`,
  nohup: `W=nohup D="$1"; export W D; nohup sh -c '${CHILD}' </dev/null >/dev/null 2>&1 & echo ok`,
};

export default class Trial extends View {
  dir = "";
  returned: Partial<Record<Way, string>> = {};
  beat: Partial<Record<Way, number>> = {};
  now = 0;

  init(_props: unknown, cx: any) {
    if (checking()) return;
    this.dir = (props() as { dir: string }).dir;
    cx.timer.every(1000, (cx: any) => this.poll(cx));
  }

  async poll(cx: any) {
    this.now = Math.floor(Date.now() / 1000);
    for (const way of ["plain", "nohup"] as Way[]) {
      const text = await readTextFile(`${this.dir}/beat-${way}`);
      if (text !== null) this.beat[way] = Number(text.trim());
    }
    cx.notify();
  }

  async start(way: Way, cx: any) {
    const started = Date.now();
    try {
      const { stdout } = await exec("sh", ["-c", COMMAND[way], "trial", this.dir], { timeout: 15000 });
      this.returned[way] = `exec rendu « ${stdout.trim()} » après ${Date.now() - started} ms`;
    } catch (e) {
      this.returned[way] = `exec a échoué après ${Date.now() - started} ms : ${String(e)}`;
    }
    cx.notify();
  }

  render() {
    const line = (way: Way) => {
      const beat = this.beat[way];
      const age = beat === undefined ? "aucun battement" : `dernier battement il y a ${this.now - beat} s (${this.now - beat <= 4 ? "VIVANT" : "arrêté"})`;
      return v_flex().gap(4)
        .child(h_flex().id(`start-${way}`).h(30).px(12).items_center().rounded(8).border_1().border_color("#3A4049").cursor_pointer()
          .on_click((_e: unknown, cx: any) => this.start(way, cx)).child(`Lancer l’enfant « ${way} »`))
        .child(div().child(this.returned[way] ?? "pas lancé")).child(div().child(age));
    };
    return v_flex().size_full().p(16).gap(16).bg("#0F1115").text_color("#C0C6CF").text_size(13)
      .child(div().child("Essai : un enfant détaché survit-il au retour d’exec ? Dossier : " + this.dir))
      .child(line("plain")).child(line("nohup"))
      .child(div().child("Fermer puis rouvrir Herdr, ou recharger l’écran : le battement doit continuer ou s’arrêter ; `trial.sh status` le dit."));
  }
}
