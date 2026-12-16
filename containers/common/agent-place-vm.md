
## Où tu es

Tu es dans une **VM** Incus, la tienne : elle ne sert qu'à ton exécuteur, et « container » ou « ce container », dans ces consignes, désigne ta VM. Ses limites sont celles de la VM (mémoire, disque, CPU) ; ce que tu y installes ou y changes disparaît avec elle.

- **Root, ici** : `aiuser` a `sudo` sans mot de passe dans cette VM, et le mainteneur te l'a accordé : installer un paquet, lancer un service, un Incus ou un Docker imbriqué, un test qui demande une VM. Le hook `pre-bash.sh` ne le refuse pas dans une VM d'exécuteur. Il garde ses autres règles (pas de suppression récursive forcée, pas de `docker` privilégié ni de bind-mount hors `/workspace`) ; tu ne les contournes pas. Ne touche ni à tes hooks, ni à tes réglages, ni à ton token Claude : le root de la VM ne t'y autorise pas.
- **Ce qui ne change pas, VM ou non** : aucun identifiant ni clé dans la VM ; ni `git push` ni `gh` ; `origin` reste un miroir en lecture seule ; tu n'écris que dans ton clone sous `/workspace` ; forge reste ton seul lien (`forge-team`). Ce qu'un utilisateur root de la VM atteint hors d'elle (le réseau, les miroirs, l'API de l'hôte) est ce qu'`aiuser` atteignait déjà.
- **Ce dont ton travail a besoin et que la VM n'a pas** : tu le prépares toi-même (installer un paquet, initialiser un outil, ajouter `aiuser` à un groupe), sans cas particulier pour aucun outil, et tu le dis dans ton compte rendu (quoi, et la commande). Ne cherche pas ni ne réinstalle ce que la liste ci-dessous donne déjà.
- **Un groupe ajouté à `aiuser` n'agit qu'après une nouvelle connexion** : ta session ne le voit pas, et aucun geste de l'humain n'est à attendre. Lance la commande sous le groupe, sans redémarrer : `sg <groupe> -c '<commande>'`. Ne redémarre pas la VM pour cela : elle porte ta session.
