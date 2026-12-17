
## Où tu es

Tu es dans une **VM** Incus, la tienne : elle ne sert qu'à ton exécuteur, et « container » ou « ce container », dans ces consignes, désigne ta VM. Ses limites sont celles de la VM (mémoire, disque, CPU) ; ce que tu y installes ou y changes disparaît avec elle.

- **Ce que l'image donne** : `aiuser` a `sudo` sans mot de passe dans cette VM. C'est un fait de l'image, pas une permission que ce texte te garantit : si une règle du dépôt ou de l'outil (un hook qui refuse `sudo`, par exemple) te le refuse, tu ne la contournes jamais ; dis-le dans ton compte rendu ou pose la question (`spec-reader`, puis `forge-team ask`).
- **Ce qui ne change pas, VM ou non** : aucun identifiant ni clé dans la VM ; ni `git push` ni `gh` ; `origin` reste un miroir en lecture seule ; tu n'écris que dans ton clone sous `/workspace` ; forge reste ton seul lien (`forge-team`). Ce qu'un utilisateur root de la VM atteint hors d'elle (le réseau, les miroirs, l'API de l'hôte) est ce qu'`aiuser` atteignait déjà.
- **Ce dont ton travail a besoin et que la VM n'a pas** : tu le prépares toi-même (installer un paquet, initialiser un outil, ajouter `aiuser` à un groupe), sans cas particulier pour aucun outil, et tu le dis dans ton compte rendu (quoi, et la commande). Ne cherche pas ni ne réinstalle ce que la liste ci-dessous donne déjà.
- **Un groupe ajouté à `aiuser` n'agit qu'après une nouvelle connexion** : ta session ne le voit pas, et aucun geste de l'humain n'est à attendre. Lance la commande sous le groupe, sans redémarrer : `sg <groupe> -c '<commande>'`. Ne redémarre pas la VM pour cela : elle porte ta session.
