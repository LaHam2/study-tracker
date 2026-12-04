# Study tracker

Une petite application web qui tourne **uniquement sur ton ordinateur**. Elle lit les dossiers de tes cours,
montre où tu en es dans chaque cours et, aux prochains jalons, planifie, chronomètre et suit ton travail.

- Pas de compte, pas de cloud, pas de télémétrie. Le serveur n’écoute que sur `127.0.0.1`.
- Elle **ne modifie, ne déplace et ne supprime jamais tes fichiers de cours**. Elle se contente de les lister, de
  les lire et de demander à macOS de les ouvrir ou de les montrer dans le Finder.

## Lancer l’application

Double-clique sur **`Start tracker.command`**. La première fois, il installe les trois dépendances
(`preact`, `htm`, `pdfjs-dist`, `katex`), puis ouvre `http://127.0.0.1:4319` dans ton navigateur. Si le tracker tourne déjà,
le lanceur ouvre simplement le navigateur. Ferme la fenêtre du Terminal pour l’arrêter.

> La première fois, macOS peut dire que le fichier vient d’un développeur non identifié : clic droit → *Ouvrir*.

Depuis un terminal : `npm start` (et `npm test` pour les tests). Il faut Node ≥ 22.13.

## Premier lancement : semestre et cours

Au premier lancement, l’application te demande de **créer un semestre** directement sur la page :

- le nom du semestre, ses dates de début et de fin, et la date à laquelle tu veux avoir rattrapé ton retard ;
- ton objectif : heures d’étude par jour, marge en %, jours off chaque semaine et jours off ponctuels ;
- les **créneaux fixes** de la semaine (cours suivis, sport, job…). Un créneau sans cours retire ce temps de ta
  capacité d’étude ; un créneau avec un cours devient une tâche d’étude récurrente ;
- les **cours**. Pour chacun, tu choisis avec le sélecteur du Finder :
  - 📘 les **lecture notes** : un seul PDF qui contient les notes de tout le semestre ;
  - 📝 le **dossier des séries** (et de leurs solutions) ;
  - en option, d’autres dossiers (anciens examens, slides, livres…) ;
  - plus le nombre de séries prévues, les heures par série, les heures de cours par semaine, la date d’examen
    (provisoire ou non), si les cours ont encore lieu et, en option, ta vitesse de lecture en pages/heure.

Tout se modifie ensuite dans **Réglages**.

### Nouveau semestre

*Réglages → + Nouveau semestre* crée un semestre vide (ton objectif journalier et tes jours off sont repris).
Ajoute ses cours et ses dossiers, puis clique sur **Rendre actif**. L’ancien semestre est archivé : rien n’est
effacé, sa progression, ses sessions et ses annotations restent dans la base, et tu peux le réactiver quand tu veux.

## Où sont les choses

| Chemin | Contenu |
|---|---|
| `config.json` | tes réglages (semestres, cours, dossiers, créneaux). Enregistré de façon atomique ; version précédente dans `config.json.bak` |
| `data/tracker.db` | base SQLite (fichiers, corrections, progression, séries, tâches) |
| `data/backups/` | une sauvegarde par jour, `tracker-AAAA-MM-JJ.db`, les 30 dernières sont gardées |
| `server.js` | serveur HTTP et API |
| `lib/` | scanner, classificateur, comptage des pages, sécurité des chemins, progression, chrono, planificateur, prévisions, suivi de lecture |
| `public/` | l’interface web (Preact + htm, sans étape de build) |
| `test/` | tests unitaires `node --test` |

## Fichiers, boîte de réception, cours (jalon 1)

**Scanner.** Scanne le PDF des lecture notes et les dossiers des cours du semestre actif, surveille les
changements et rescanne tout toutes les 60 s. Il ignore `.DS_Store`, `Thumbs.db`, `desktop.ini`, les fichiers de
compilation LaTeX (`.aux .log .synctex.gz …`), tout ce qui commence par `_`, `.` ou `~$`, ainsi que `node_modules`,
`.git`, `venv`, `__pycache__` et `build`. Ces listes se modifient dans Réglages. Les liens symboliques ne sont
jamais suivis.

**Classificateur.** Chaque fichier reçoit un type : lecture notes, slides, série, toutes les séries en un PDF,
solution, examen, solution d’examen, livre, article, mes notes, code, autre. Le numéro de série est lu dans des noms
comme `sheet-08`, `Sheet03`, `ex04`, `serie01`, `Série 7`, `assignment2`, `Problem_set_1`, `Blatt 3`, `Übung 5`, `hw2`,
`sol01`, `Lösung 4`, et le numéro de cours dans `Lecture 7`, `lec03`, `VL5`. Dans le dossier des séries, un simple
numéro (`03.pdf`) est une série, et un fichier dans un sous-dossier `Solutions/` est une solution. Les séries sont
associées à leurs solutions et les doublons sont signalés. Tes propres rédactions `.tex`/`.md` comptent comme
*mes notes*.

**Nombre de pages.** Calculé en arrière-plan avec `pdfinfo` s’il est installé, sinon avec pdf.js dans un worker,
et mis en cache par chemin + date de modification + taille.

**Boîte de réception.** Les fichiers qui apparaissent dans un dossier après son premier scan attendent ici que tu
les confirmes. Confirmer une nouvelle série crée une tâche comme « Ana — série 9 ».

**Fichiers.** Tous les fichiers du semestre ; tu peux corriger le cours, le type ou le numéro. Les corrections
sont gardées par fichier et survivent aux rescans (↺ revient au classement automatique).

**Tableau de bord.** Une carte par cours : « ma page » et le front du cours dans les lecture notes (modifiables),
le retard de lecture en pages et en heures, les séries (faites / publiées / prévues ; clique sur une série pour la
marquer faite), le compte à rebours jusqu’à l’examen et les heures de travail restantes.

**Réglages.** Modifie tout `config.json` : semestres, cours, dossiers, créneaux, valeurs par défaut, fichiers ignorés.

## Sécurité

Chaque chemin envoyé par le navigateur doit se trouver dans un dossier configuré pour un cours (ou être le PDF des
lecture notes). Il est résolu avec `realpath`, donc ni `..` ni un lien symbolique ne permettent d’en sortir ; les
octets nuls sont refusés ; rien ne passe par un shell (uniquement `execFile`). Le serveur ne répond qu’aux requêtes
adressées à `127.0.0.1`/`localhost` sur son port, et chaque requête d’écriture exige un en-tête spécial, pour
qu’aucun autre site web ne puisse le piloter.

## Chrono, Aujourd’hui, Plan, Prévisions, Temps (jalons 2 et 4)

**Chrono.** « Commencer à étudier » (barre latérale) : choisis le cours et l’activité (lecture du script, cours, série,
révision, projet). Les boutons ▶ des cartes de cours, des séries et des tâches lancent le chrono directement.
❚❚ Pause : les pauses ne comptent pas. ■ Stop : corrige les minutes, indique la page atteinte (met à jour « ma page »
et mesure ton rythme en pages/heure), marque la série faite, note ta concentration de 1 à 5. Le chrono est enregistré
dans la base : il survit à la fermeture de l’onglet ou au redémarrage. L’onglet du navigateur affiche le temps.

**Aujourd’hui** (page d’accueil). Les tâches du jour : coche-les, ▶ pour les chronométrer, → pour les repousser au
prochain jour d’étude (elles sont alors épinglées 📌). À droite : le prochain jour et les échéances. « + Tâche » ajoute
ta propre tâche n’importe quel jour.

**Plan.** « Générer le plan » répartit le travail restant jusqu’à ta date objectif :
- la lecture de « ma page » jusqu’au front du cours, par blocs d’environ 2 h, à ton rythme *mesuré* (6 p/h par défaut) ;
- chaque série ouverte, publiée ou encore attendue (une série attendue n’est pas planifiée avant sa date de
  publication estimée : une par semaine) ;
- chaque semaine, « suivre le cours » pour les cours qui ont encore lieu, jusqu’à la fin du semestre.

Capacité du jour = heures par jour − créneaux bloqués − marge. Le travail dû dans la semaine passe en premier, sinon
le cours avec le plus de travail restant, avec au maximum N h d’un même cours par jour (5 h par défaut). Reconstruire
garde les tâches faites, celles que tu as déplacées et tes propres tâches. Le travail en retard est reporté
automatiquement à la première ouverture de chaque journée ; « Replanifier depuis aujourd’hui » fait pareil à la
demande. Les créneaux manqués ne sont pas reportés. Cocher une tâche de lecture met « ma page » à sa dernière page ;
cocher une série la marque faite, et inversement.

**Prévisions.** La courbe des heures restantes : *Réel* (un point par jour depuis la création du plan), *Selon le
plan* et *À mon rythme* (ta moyenne chronométrée des 7 derniers jours complets). Avec le nécessaire par jour d’étude,
la date à laquelle tu seras à jour à ce rythme, et un tableau par cours (« en retard » sous 80 % de ce que
l’objectif demande par semaine), plus une courbe par cours.

**Temps.** Aujourd’hui contre l’objectif, pauses, semaine, heures par jour sur 14 jours, efficacité par cours
(concentration, temps effectif, pages/h, heures par série), toutes les sessions, et un formulaire pour ajouter une
session oubliée.

## Lecteur PDF intégré (jalon 3)

Les boutons 📖 (« Lire ») ouvrent un PDF *dans* le tracker, aussi depuis tracker.example.com. Le fichier n’est jamais
modifié. Le script principal s’ouvre à la page après « ma page » ; les autres PDF rouvrent là où tu t’étais arrêté.

- Défilement continu, ←/→ pour changer de page, zoom comme dans Aperçu (pincement ou ⌘/ctrl + molette sous le
  curseur, ⌘ +, ⌘ −, ⌘ 0, menu : largeur, page entière, 50–400 %). Le zoom est mémorisé.
- Plein écran avec F (Échap pour sortir) ; le chrono reste visible dans la barre.
- Barre latérale : table des matières, miniatures, recherche (⌘F ; Entrée = suivant, Maj+Entrée = précédent).
  Liens internes et externes cliquables, texte sélectionnable, mode **pages sombres** pour lire le soir.
- **« Ma page » avance toute seule** dans le script : si tu restes au moins 20 s sur la page qui suit « ma page » puis
  passes à la suivante, elle compte comme lue. Sauter en avant ou revenir en arrière ne change rien. Boutons
  « ✓ Lu jusqu’à p. N » et « Le cours est ici » (front du cours).
- Quand tu arrêtes un chrono de lecture, le dialogue propose la page atteinte dans le lecteur.
- Les PDF protégés demandent le mot de passe à chaque fois ; il n’est jamais enregistré.
- Pas encore fait : annotations (surligneur, stylo, notes) et export d’une copie annotée.

## ChatGPT (crédits API OpenAI)

Page **ChatGPT** dans la barre latérale, et panneau ✨ dans le lecteur PDF.

- Utilise tes **crédits API** (platform.openai.com), pas l’abonnement ChatGPT. Colle ta clé dans *Réglages → ChatGPT* :
  elle est gardée sur ce Mac dans `data/secrets/openai.key` (permissions 600) — ou lue dans la variable
  `OPENAI_API_KEY` — et n’est **jamais** renvoyée au navigateur. Le serveur du tracker appelle OpenAI lui-même.
- Les conversations sont rangées par cours dans la base du tracker ; OpenAI est prié de ne pas les conserver
  (`store: false`).
- Dans le lecteur : **Page N** joint le texte de la page affichée ; sélectionner un passage fait apparaître
  **Demander à ChatGPT**. Le nom du cours est ajouté aux instructions.
- Réponses en continu, Markdown et formules LaTeX (KaTeX). Le texte du modèle est toujours échappé : il ne peut
  pas injecter de HTML.
- Réglages : modèle (« Mes modèles » liste ceux de ta clé), effort de raisonnement, instructions, et un **budget
  mensuel** au-delà duquel le chat se bloque. Le coût est estimé à partir des tokens et des prix des modèles
  (gpt-6.2-astra, gpt-6.2-sol, gpt-6.1-terra, gpt-6-luna) ; pour un autre modèle, saisis son prix. Le montant
  exact reste celui de platform.openai.com.
- Fonctionne aussi depuis tracker.example.com (protégé par Cloudflare Access : personne d’autre ne peut utiliser tes
  crédits).

## Crédits (toute la scolarité)

Page **Crédits** : chaque cours (réussi, en cours, prévu ou échoué) avec sa catégorie ETH, ses ECTS, son semestre et sa note. Ce n’est pas lié au semestre actif.

- Catégories : cours principaux (maths appliquées / pures), cours à option (appliqués / purs), Application Area, séminaire, semester paper, Science in Perspective (GESS), mémoire de Master, exigences supplémentaires (Auflagen) et hors cursus. Les deux dernières ne comptent jamais dans les 90 crédits.
- Règles du MSc Applied Mathematics (Art. 32 du règlement 2012, version du 01.06.2023, confirmée par les slides D-MATH du 14.09.2026) : 90 crédits dont au moins 26 en cours principaux + option (≥ 14 en cours principaux, ≥ 14 en maths appliquées), 8 dans une seule Application Area, 12 en séminaires + semester papers (≥ 8 en semester papers, dont un dans l’Application Area ; au moins 2 séminaires/semester papers au total), 2 GESS, 30 pour le mémoire. Le reste jusqu’à 90 vient des cours principaux/option, de l’Application Area ou des séminaires/semester papers. Le MSc Mathematics (Art. 31) est aussi disponible.
- Barres : plein = réussi, clair = en cours ou prévu. Moyenne pondérée par les ECTS (séminaires et semester papers sont réussi/échoué, Auflagen et hors cursus exclus).
- Les cours de tes semestres sont proposés en un clic (« Cours du tracker pas encore comptés »).

## App Mac « Study Tracker » (Touch ID)

`/Applications/Study Tracker.app` ouvre le tracker dans sa propre fenêtre et se déverrouille avec Touch ID (ou le mot de passe du Mac).

- **Installer / mettre à jour** : `scripts/install-app.sh`. Le script compile l’app (Command Line Tools suffisent), l’installe et crée un nouveau jeton aléatoire : la version en clair va dans le Trousseau (lisible par l’app seulement), son empreinte SHA-256 dans `data/secrets/app-token.sha256`.
- **Verrou local** : dès que ce fichier existe, `http://127.0.0.1:4319` refuse tout navigateur de ce Mac (« Study Tracker est verrouillé »). Seule l’app, après Touch ID, obtient une session (cookie HttpOnly, 12 h max, perdue au redémarrage du serveur).
- **Reverrouillage** : veille, écran verrouillé, fermeture de la fenêtre, ⌘L, ou après une période en arrière-plan (10 min par défaut, réglable dans le menu Study Tracker → Verrouiller après inactivité).
- **Raccourcis** : ⌘1 Aujourd’hui, ⌘2 Plan, ⌘3 Cours, ⌘4 ChatGPT, ⌘, Réglages, ⌘R recharger, ⌘+ / ⌘− zoom, ⌘[ / ⌘] précédent / suivant.
- **tracker.example.com** n’est pas concerné : il reste protégé par Cloudflare Access.
- **Retirer l’app et le verrou** : `scripts/uninstall-app.sh` (le tracker se rouvre alors dans n’importe quel navigateur du Mac).

## Accès à distance : tracker.example.com

Le tracker est aussi joignable sur **https://tracker.example.com**, via un tunnel Cloudflare vers ce Mac.

- **Ça ne marche que si le Mac est allumé et ta session ouverte.** Le serveur reste sur le Mac et le tunnel
  ne fait que transmettre les requêtes vers `127.0.0.1:4319`.
- **Protégé par Cloudflare Access** (application « StudyTracker », règle « Moi uniquement » = `you@example.com`).
  En plus, le serveur vérifie lui-même la signature du jeton Access de chaque requête venue de Cloudflare
  (`lib/access.js`) : sans jeton valide, il refuse, même si Access était mal réglé.
- **À distance**, les boutons qui agissent sur le Mac (Ouvrir, Finder, sélecteur de dossiers) sont masqués et
  bloqués côté serveur.
- Les réglages d’accès sont dans `config.json → remote` (hôte, domaine d’équipe Access, AUD). Ils ne se modifient
  qu’à la main, jamais depuis l’app.
- Le tunnel : `~/.cloudflared/config.yml` (tunnel `study-tracker`).

**Démarrage automatique.** `scripts/install-autostart.sh` installe deux LaunchAgents
(`com.example.study-tracker` et `com.example.study-tracker-tunnel`) qui démarrent le tracker et le tunnel à
l’ouverture de session et les relancent s’ils s’arrêtent. Journaux : `data/logs/`. Pour annuler :
`scripts/uninstall-autostart.sh`.

## Tests

`npm test` lance les tests unitaires des modules purs : classificateur, sécurité des chemins, progression,
vérification Access, chrono, planificateur, prévisions, suivi des pages du lecteur et client OpenAI.
