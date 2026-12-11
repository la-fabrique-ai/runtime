// Quitter une fois la sortie écrite. process.exit() n'attend pas un tube ou une socket dont le lecteur est lent : ce
// qui reste en file est perdu (une réponse de forge-host rpc coupée à 8 ou 16 Kio à travers ssh). Une écriture vide
// passe après tout ce qui est en file : son rappel vient quand tout est écrit, ou quand le flux a échoué (un lecteur
// parti), et le code de sortie reste celui donné.
export async function exitWhenWritten(code: number): Promise<never> {
  await Promise.all([process.stdout, process.stderr].map((stream) => new Promise<void>((resolve) => {
    if (stream.destroyed || !stream.writable) return resolve();
    stream.write("", () => resolve());
  })));
  process.exit(code);
}
