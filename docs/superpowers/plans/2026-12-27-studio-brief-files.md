# Les fichiers d'un dossier du Studio dans le jeu de briefs : plan

Le Studio range des PDF, des PNG et des JPEG (4 Mio au plus) à côté des briefs et les cite par un chemin relatif. Le
runtime les reçoit, dans un seul sens.

## Ce qui est livré par le Studio (lu dans son code, pas dans ses plans)
- La liste `GET /backlogs/{key}/specs` donne `docType: "file"`, `updatedAt` et le parent (un dossier ou une base), sans
  le `sha256`. `GET /specs/{id}` donne `file: { mimeType, size, sha256 }`. `GET /files/{id}` donne les octets.
- Un nom est simplifié (`[a-z0-9-]+.(pdf|png|jpg)`), les titres des dossiers sont libres.
- Renommer ou déplacer un fichier change le chemin que le Studio sert dans un brief sans changer sa `revision` ni son
  `updatedAt`.

## Décisions
1. **Client d’octets** : `studioBytes`, à côté du client JSON dans `shared/src/studio-http.ts`. Même refus qu'aujourd'hui (redirection, 401, 429), 30 s, une
   borne en octets comptée en lisant, puis la taille, le `sha256` et le type lu dans les octets.
2. **Verbe d'hôte `brief-file`**, au contrôle seul. La requête de l'API reste bornée à 2 Mio (elle vaut pour tous les
   conteneurs) : un fichier arrive en morceaux de 1 Mio, gardés en mémoire, un seul envoi à la fois. Rien n'est écrit
   avant que l'hôte ait lui-même vérifié la taille, l'empreinte, le type et le chemin.
3. **À qui est un fichier** : l'hôte tient `.forge/studio-files/<jeu>.json` (chemin, empreinte de ce qu'il a écrit). Il
   ne remplace ni ne retire qu'un fichier encore égal à cette empreinte.
4. **Le relevé** : `<état>/studio-brief-files.json`, par identifiant (chemin, `sha256`, `updatedAt`). Un déplacement
   reprend les octets du jeu, sans téléchargement.
5. **Les briefs d'abord**, puis les fichiers, avec une borne par passe. L'échec d'un fichier est dit et n'arrête rien.
6. **Un chemin qui change** : les briefs qui citent le fichier sont relus au Studio (leur `hash` au relevé est vidé, ce
   que la passe sait déjà traiter).
7. **`./x.png` rendu `x.png`** : une comparaison des textes aux liens de fichier près, faite par l'hôte lui-même
   (`shared/src/ticket/file-links.ts`), qui ne reconnaît que deux écritures du même chemin.

## Fichiers
Neufs : `shared/src/ticket/brief-files.ts`, `shared/src/ticket/file-links.ts`,
`host/src/services/briefs/studio-files.ts`, `host/src/container-api/brief-file.ts`,
`containers/control/src/studio/brief-files.ts`. Retouchés : `studio-http.ts`, `briefs.ts`, `host-client.ts`, `missions.ts`, `write.ts`.
