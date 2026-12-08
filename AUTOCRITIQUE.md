# Autocritique — 500 points, tous traités

Base : commit `05bdecf` (« Robust tracking pipeline, review fixes, tests and CI »).
Méthode : relecture ligne à ligne de chaque fichier, `tsc --checkJs` (45 erreurs au départ),
ESLint, tests unitaires, test de bout en bout dans Chromium headless avec une fausse webcam
(visage réel, yeux ouverts puis fermés), et mutation volontaire du code pour vérifier que
les nouveaux tests détectent bien les régressions.

Légende : **[BUG]** comportement faux · **[ROB]** robustesse/erreurs · **[SÉC]** sécurité ·
**[PERF]** performance · **[UX]** ergonomie/accessibilité · **[CODE]** lisibilité/maintenance ·
**[TEST]** couverture de test manquante · **[DOC]** documentation.
Chaque point se lit « problème → ce qui a été fait ».

Résultat final : `npm run check` = lint ✓, typecheck ✓ (0 erreur), **160/160 tests** ;
test navigateur **23/23** (avec visage réel et CSP active).

---

## 1. `server.js` — serveur local (1–78)

1. [SÉC] Aucune protection contre le DNS rebinding : un site pouvait faire pointer son domaine sur 127.0.0.1 et parler au serveur → contrôle de l'en-tête `Host` (`allowedHost`), sinon 421.
2. [SÉC] Pas moyen d'autoriser un nom de machine LAN légitime → variable `ALLOWED_HOSTS`.
3. [SÉC] Les sous-domaines `*.localhost` n'étaient pas traités → acceptés (ils résolvent toujours en local).
4. [SÉC] `localhost.evil.com` aurait pu passer un test naïf de préfixe → comparaison exacte du nom d'hôte, testée.
5. [CODE] Le parsing du Host était ad hoc → `hostName()` via `URL` (gère `[::1]:80`, majuscules, ports).
6. [SÉC] Les WebSockets ne vérifiaient pas le Host → `verifyClient` contrôle Host + Origin.
7. [BUG] Une page ouverte depuis l'IP LAN du PC ne pouvait rien enregistrer (Origin refusée) → l'Origin identique au Host demandé est acceptée.
8. [SÉC] Une Origin `file://` ou `chrome-extension://` n'était pas explicitement rejetée → seuls http/https.
9. [BUG] Port par défaut d'une Origin https mal déduit (80 au lieu de 443) → corrigé.
10. [SÉC] Pas d'en-tête `Referrer-Policy` → `no-referrer`.
11. [SÉC] Pas de `Permissions-Policy` → caméra/micro réservés à nos pages, géolocalisation interdite.
12. [SÉC] Pas de `Cross-Origin-Resource-Policy` → `same-origin`.
13. [CODE] `X-Content-Type-Options` répété à la main dans chaque réponse → constante `SECURITY_HEADERS`.
14. [SÉC] La 416 (plage invalide) n'avait pas les en-têtes de sécurité → ajoutés.
15. [PERF] Aucun cache conditionnel : tout fichier statique renvoyé en entier → `ETag` faible.
16. [PERF] Pas de `Last-Modified` → ajouté.
17. [PERF] `If-None-Match` ignoré → 304.
18. [PERF] `If-Modified-Since` ignoré → 304 (arrondi à la seconde, comme HTTP).
19. [BUG] Pas de requêtes `Range` : les vidéos de fond ne pouvaient pas être parcourues/bouclées proprement → 206 avec `Content-Range`.
20. [BUG] Plage non satisfaisable non signalée → 416 avec `bytes */taille`.
21. [BUG] Plage suffixe `bytes=-N` non gérée → gérée (et `-0` = 416).
22. [ROB] Plages multiples (`a-b,c-d`) → ignorées proprement (fichier entier) au lieu d'une réponse cassée.
23. [BUG] `If-Range` ignoré : un fichier remplacé pouvait renvoyer un morceau du nouveau → plage honorée seulement si l'ETag correspond.
24. [CODE] `Accept-Ranges: bytes` absent → annoncé.
25. [PERF] Le flux de lecture continuait après déconnexion du client → détruit sur `close`.
26. [PERF] Types MIME manquants (jpg, jpeg, webp, gif, ico, txt) → ajoutés.
27. [ROB] `send()` n'envoyait pas de `Content-Length` → ajouté.
28. [BUG] `send()` écrivait un corps sur les requêtes HEAD → plus de corps, longueur réelle conservée.
29. [BUG] `send()` envoyait un `Content-Type` sur 204/304 → supprimé.
30. [TEST] HEAD sans test → test « Content-Length présent, corps vide, même longueur qu'un GET ».
31. [ROB] `/api/health` acceptait n'importe quelle méthode → GET/HEAD seulement, sinon 405.
32. [UX] `/api/health` ne donnait pas l'uptime → ajouté.
33. [ROB] Événement `req 'aborted'` déprécié dans Node → `close` + `req.complete`.
34. [ROB] Nombre de clients WebSocket illimité (boucle de reconnexion = fuite) → 64 maximum.
35. [ROB] Une socket qui ne dit jamais `hello` restait ouverte indéfiniment → coupée après 10 s.
36. [TEST] Le délai `hello` n'était pas configurable, donc pas testable → option `helloTimeout`.
37. [SÉC] Une socket pouvait changer de rôle à chaque `hello` (un overlay se déclarant ensuite « control » pour écrire les réglages) → rôle choisi une seule fois.
38. [TEST] → test « un overlay ne peut pas devenir control ».
39. [SÉC] L'état reçu par WebSocket acceptait `settings` sous forme de tableau → objet simple exigé.
40. [SÉC] Un skin non-image (ex. `javascript:`) pouvait être enregistré → regex `data:image/...;base64`.
41. [SÉC] Le message brut du control était relayé tel quel aux overlays (champs inconnus, skin invalide) → relais de la version nettoyée.
42. [TEST] → test « champs inconnus et skin invalide supprimés côté overlay ».
43. [ROB] `state.json` corrompu ou modifié à la main était chargé sans validation → `cleanState()` au démarrage.
44. [UX] Un `state.json` illisible était ignoré en silence → avertissement dans la console.
45. [TEST] → test « état sur disque invalide = pas d'état (204) + avertissement ».
46. [CODE] Validation de l'état dupliquée → une seule fonction `cleanState`, exportée et testée.
47. [PERF] `readFileSync` du fichier méta du fond à chaque GET (bloque la boucle d'événements) → type gardé en mémoire, mis à jour au PUT/DELETE.
48. [TEST] → test « type du fond conservé après redémarrage, suppression → 204 ».
49. [CODE] Regex de type média répétée → `MEDIA_TYPE_RE`.
50. [PERF] Chaque mouvement de curseur réécrivait `state.json` même sans changement → écriture sautée si identique.
51. [BUG] `close()` n'attendait pas la dernière écriture : réglages perdus à l'arrêt → attend l'écriture en cours.
52. [TEST] → test « close() attend la dernière écriture, aucun .tmp restant ».
53. [ROB] `close()` pouvait attendre des connexions keep-alive → `closeAllConnections()`.
54. [ROB] Un deuxième Ctrl+C n'arrêtait pas immédiatement → arrêt forcé au second signal.
55. [ROB] `PORT=abc` donnait silencieusement 8417 → message d'erreur clair et sortie.
56. [BUG] Le message d'erreur PORT disait « 1 à 65535 » alors que 0 est accepté → message corrigé (« 0 = port libre »).
57. [UX] Écoute sur `0.0.0.0` sans avertissement → message « d'autres appareils du réseau peuvent l'ouvrir ».
58. [DOC] En-tête du fichier ne mentionnait pas `ALLOWED_HOSTS` → documenté.
59. [TEST] `hostName` non testé → cas IPv6, majuscules, vide, undefined.
60. [TEST] `allowedHost` non testé → listes de noms acceptés/refusés.
61. [TEST] `parseRange` non testé → plages normales, suffixe, ouvertes, invalides, multiples.
62. [TEST] Réponses 206/416 non testées → test d'intégration.
63. [TEST] 304 non testé → ETag et If-Modified-Since.
64. [TEST] En-têtes de sécurité non testés → vérifiés sur chaque type de réponse.
65. [TEST] Refus 421 non testé → test brut avec un Host forgé (fetch interdit de le modifier).
66. [TEST] Écriture depuis l'adresse LAN non testée → acceptée pour son propre Host, refusée depuis une autre machine ou `file://`.
67. [TEST] Socket muette non testée → coupée par le serveur.
68. [ROB] `ws` ré-émettait l'erreur EADDRINUSE et faisait planter le process (corrigé au tour précédent) → test conservé.
69. [CODE] JSDoc manquant sur `serveFile`, `allowedOrigin`, `send` → ajouté.
70. [CODE] Types implicites `any` relevés par tsc dans `server.js` → annotés.
71. [ROB] Fichiers `.tmp` d'un crash pendant un upload → nettoyés au démarrage (vérifié).
72. [ROB] Deux uploads simultanés pouvaient mélanger leurs octets → fichier temporaire propre à chacun (vérifié, testé).
73. [ROB] Un upload remplacé par un plus récent répondait une erreur → 409 explicite, ignorée côté client.
74. [ROB] Le flux de lecture pouvait émettre une erreur non gérée → `res.destroy()`.
75. [SÉC] `Cache-Control: no-store` pour l'API, `public, max-age=3600` seulement pour modèles et bibliothèques → vérifié.
76. [ROB] Un client bloqué (OBS gelé) faisait gonfler le tampon d'envoi → petits messages sautés au-delà de 4 Mo (vérifié).
77. [CODE] `isPlainObject` défini une fois au niveau module → réutilisé.
78. [DOC] Codes de retour (204 pour « rien d'enregistré ») expliqués en commentaire.

## 2. `src/main.js` — application (79–150)

79. [CODE] Les champs de `App` apparaissaient au fil des méthodes (tsc : 20+ propriétés inconnues) → tous déclarés et typés dans le constructeur.
80. [ROB] Pas de détection WebGL : page noire sans explication → message « activez l'accélération matérielle ».
81. [UX] Erreur d'initialisation affichée sans style d'erreur → la pastille passe au rouge.
82. [ROB] `e.message` sur des valeurs non-Error (chaîne, null) → `errorMessage(e)` partout (12 endroits).
83. [ROB] Échec de chargement du traqueur visage : message brut → `errorMessage`.
84. [ROB] Échec du traqueur bras/mains : idem → corrigé.
85. [ROB] Export des réglages : idem → corrigé.
86. [ROB] Import des réglages : idem → corrigé.
87. [ROB] Upload du fond vers OBS : idem → corrigé.
88. [ROB] Erreur d'image de fond : idem → corrigé.
89. [ROB] Erreur de skin par fichier : idem → corrigé.
90. [ROB] Erreur de skin par pseudo : idem → corrigé.
91. [ROB] Erreur de frame : idem → corrigé.
92. [ROB] Fond par lien : `deleteBackground`/`clearFile` pouvaient rejeter sans message → try/catch + toast.
93. [ROB] Suppression du fond : idem → try/catch + toast.
94. [BUG] `loadUsername` sauvegardait deux fois (setSkin sauvegarde déjà) → une seule fois.
95. [BUG] À l'import, la page se rechargeait avant que le skin soit enregistré → `await storeSkin`.
96. [ROB] Échec d'enregistrement du skin silencieux → toast « il sera perdu au rechargement ».
97. [BUG] `resetSkin` n'attendait pas l'effacement asynchrone du skin stocké → `await`, erreurs capturées.
98. [UX] Le toast de `resetSkin` ne disait pas que les visages étaient régénérés → précisé.
99. [BUG] Menus caméra/micro indexés par libellé : deux webcams identiques → une disparaissait → `deviceOptions` (suffixes « (2) »).
100. [UX] Périphérique enregistré débranché : il disparaissait du menu → « (not connected) ».
101. [CODE] Message d'erreur micro produit par `cameraErrorMessage` (nom trompeur, mauvais module) → `mediaErrorMessage` dans `devices.js` (alias conservé).
102. [CODE] `stopCamera` incrémentait `tracker.startToken` (détail interne) → `tracker.cancel()`.
103. [CODE] `stopMic` incrémentait `mic.token` → `mic.cancel()`.
104. [CODE] `toggleCamera` async sans rien attendre ni retourner → retourne l'état final.
105. [CODE] `toggleMic` idem → retourne la promesse.
106. [BUG] Source de bouche « both » traitée par un `else` implicite (toute valeur inconnue = « les deux ») → condition explicite.
107. [PERF] `tracker.mouthMetric` réassigné à chaque frame → lu à la demande via une fonction.
108. [PERF] URL Blob du worker de fond jamais libérée → `revokeObjectURL` juste après création.
109. [PERF] Reconstruction complète du modèle à chaque cran de curseur → regroupée par `requestAnimationFrame`.
110. [PERF] Rugosité, ombrage, jambes et échelle reconstruisaient toute la géométrie → appliqués en place (`applyCheap`).
111. [PERF] Réglages reçus par l'overlay OBS : reconstruction même pour un changement mineur → seulement si une clé de géométrie change.
112. [BUG] Le rAF de reconstruction en attente n'était pas annulé par une reconstruction immédiate → annulé.
113. [BUG] Aperçu webcam pas effacé à l'arrêt de la caméra (dernière image figée) → `clearPreview()`.
114. [UX] L'étiquette de l'aperçu restait « tracking » après l'arrêt → réinitialisée.
115. [BUG] `freshTrack` restait vrai après l'arrêt → remis à faux.
116. [ROB] Caméra enregistrée invalide → `setCamera` refuse, retour au préréglage.
117. [UX] Raccourcis limités à H et C → W (webcam), M (micro), Esc (éditeur), ? (aide).
118. [UX] La touche maintenue répétait l'action (webcam allumée/éteinte en boucle) → `e.repeat` ignoré.
119. [UX] Les raccourcis ne faisaient pas `preventDefault` → corrigé.
120. [UX] Esc ne fermait pas l'éditeur → ferme, même depuis un champ.
121. [UX] Aucune aide sur les raccourcis → toast « ? ».
122. [ROB] `e.target.tagName` sur une cible non-HTMLElement → vérification `instanceof`.
123. [BUG] Réglages modifiés dans les 300 ms avant la fermeture de l'onglet : perdus → sauvegarde sur `pagehide`.
124. [BUG] Même chose pour l'état partagé avec OBS → `pushState(true)` sur `pagehide`.
125. [UX] Choisir deux fois le même fichier ne redéclenchait rien → `input.value = ''` documenté et typé.
126. [ROB] `e.target.files[0]` sans garde → `files?.[0]`.
127. [UX] Erreur d'affichage du fond silencieuse → `bg.onError` → toast (pas sur l'overlay).
128. [CODE] `window.app` non expliqué → commentaire (diagnostic F12).
129. [CODE] Champs privés (`_camSent`, `_errT`, `_pushT`…) non initialisés → initialisés.
130. [CODE] `canvasEl()` typé pour éviter les casts répétés.
131. [CODE] `this.overlays`/`this.controls` initialisés deux fois → une seule.
132. [ROB] `getContext('2d')` pouvait retourner null → `?.`.
133. [CODE] Promesse `setTimeout` en forme concise (règle ESLint) → bloc.
134. [ROB] Reconnexion caméra : backoff vérifié (1 s → 10 s), arrêt manuel respecté.
135. [CODE] Type de `settings` relié au typedef de `settings.js`.
136. [TEST] Raccourcis H et ? non testés → test navigateur.
137. [TEST] Regroupement des reconstructions non testé → test navigateur (3 demandes = 1 reconstruction).
138. [TEST] `applyCheap` non testé → test navigateur (rugosité appliquée sans reconstruction).
139. [TEST] Skin stocké en IndexedDB non testé → test navigateur (et absent de localStorage).
140. [TEST] Arrêt/démarrage rapides non testés → « une seule caméra active » (conservé, repassé).
141. [TEST] Débranchement webcam → test « reconnexion » repassé.
142. [TEST] Perte du contexte WebGL → test repassé.
143. [ROB] Une erreur dans une frame bloquait toute l'app (avant) → `safeFrame` limité à 1 message / 5 s (vérifié).
144. [UX] Message de frame en erreur renvoie vers la console → conservé, avec `errorMessage`.
145. [CODE] `SHORTCUTS` en constante unique (même texte pour l'aide et la doc).
146. [ROB] `refreshDevices` après démarrage du micro et de la caméra (libellés disponibles) → vérifié.
147. [UX] Avertissement si la webcam ne fournit pas les FPS demandés → conservé.
148. [ROB] Mode overlay : pas de toasts d'erreur de fond (invisible dans OBS) → filtré.
149. [CODE] Commentaire du ticker de fond (pourquoi un worker) → conservé et précisé.
150. [CODE] Import inutilisé (`cameraErrorMessage`) retiré.

## 3. `src/tracking.js` — caméra et MediaPipe (151–190)

151. [BUG] Les filtres utilisaient l'heure de traitement, pas l'heure de capture : un traitement irrégulier devenait du tremblement → `captureTime` de `requestVideoFrameCallback`.
152. [ROB] Heure de capture absurde (horloge différente, futur) → `frameTime()` la rejette et retombe sur l'heure de traitement.
153. [ROB] Deux frames avec le même horodatage (dt = 0) → temps strictement croissant garanti.
154. [TEST] `frameTime` non testé → 5 cas (capture plausible, absente, future, ancienne, non croissante).
155. [PERF] Un nouvel objet échantillon visage créé à chaque frame affichée → objet réutilisé.
156. [PERF] Même chose pour l'échantillon corps → réutilisé.
157. [PERF] `exists()` faisait une requête HEAD par modèle à chaque (re)démarrage → mémorisé par URL.
158. [ROB] Ce HEAD pouvait être servi depuis le cache HTTP → `cache: 'no-store'`.
159. [BUG] `onpause` → `play()` pouvait boucler si le navigateur insiste pour mettre en pause → au plus une relance par seconde.
160. [CODE] Erreur « superseded » fabriquée à la main (`err.superseded = true`) → classe `SupersededError`.
161. [CODE] `cancel()` ajouté : arrêter et annuler un démarrage en attente de permission.
162. [CODE] `mouthMetric` chaîne mutée de l'extérieur → fonction fournie par l'app.
163. [CODE] Champs `newFrame`, `captureT`, `_lastFrameT` non déclarés → déclarés et documentés.
164. [CODE] Message de redémarrage du traqueur avec `e.message` → `errorMessage`.
165. [CODE] `geo` typé `Partial<ReturnType<typeof faceMetrics>>` (tsc).
166. [CODE] `mediaErrorMessage` déplacé dans `devices.js`, ré-export pour compatibilité.
167. [ROB] `getUserMedia` qui ne répond jamais → délai de 12 s, flux tardif arrêté (vérifié).
168. [ROB] Démarrage remplacé pendant l'attente de permission → flux arrêté, voyant caméra éteint (vérifié).
169. [ROB] GPU indisponible → repli CPU (vérifié dans le test navigateur : délégués rapportés).
170. [ROB] 3 erreurs de suite → redémarrage du traqueur (vérifié).
171. [ROB] Piste vidéo terminée par Windows → `onEnded` → reconnexion (testé).
172. [TEST] Visage réel : détection, blink pendant le clip yeux fermés, yeux ouverts pendant le clip neutre → test navigateur avec `.y4m` régénéré.
173. [TEST] Valeurs de pose toujours finies → test navigateur.
174. [PERF] `faceSample` lu à chaque frame affichée sans allocation → vérifié.
175. [CODE] Horodatage de pose (`poseT`) aligné sur le même temps que le visage.
176. [CODE] `captureT` remis à 0 après usage (pas réutilisé pour la frame suivante).
177. [ROB] `expectedDisplayTime` utilisé si `captureTime` absent (webcams sans métadonnées).
178. [DOC] Commentaire « pourquoi rVFC et pas currentTime » conservé.
179. [CODE] Import `errors.js` / `timing.js` au lieu de logique locale.
180. [ROB] Modèle local absent → modèle Google (vérifié) ; en sandbox, modèles récupérés via npm pour les tests.
181. [ROB] `.task` (≈17 Mo) bien ignorés par git (`.gitignore`) → vérifié.
182. [CODE] Options MediaPipe (visage/pose/mains) en constantes nommées → conservé.
183. [PERF] Lecture des blendshapes en un seul passage → conservé.
184. [ROB] Matrice de transformation non finie → mesure rejetée (vérifié).
185. [CODE] Fonction `withTimeout` documentée.
186. [CODE] Typage de la vidéo et des canvas (tsc).
187. [ROB] `video.play()` rejeté par AbortError (arrêt pendant le démarrage) → ignoré proprement (vérifié).
188. [CODE] Suppression des commentaires obsolètes sur l'ancien horodatage.
189. [TEST] `cancel()` couvert indirectement par « arrêt/démarrage rapides » (navigateur).
190. [DOC] README : section « Timing » sur l'heure de capture.

## 4. `src/audio.js` — micro (191–202)

191. [BUG] Lissages `Math.min(1, dt*k)` dépendants du nombre d'images/s (plus rapide à 30 fps qu'à 144) → `approach(dt, k)` exponentiel.
192. [BUG] Même défaut pour le décroché du niveau en dB → corrigé.
193. [BUG] Même défaut pour `talk` (micro) → corrigé.
194. [BUG] Même défaut pour la mâchoire (visage) → corrigé.
195. [BUG] Même défaut pour `talk` (visage) → corrigé.
196. [TEST] → test « jauges de bouche identiques à 30/60/144 fps ».
197. [CODE] Champs non typés (tsc) → `MediaStream`, `AudioContext`, `AnalyserNode`, `Float32Array<ArrayBuffer>`.
198. [CODE] Erreur « superseded » à la main → `SupersededError`.
199. [CODE] `cancel()` ajouté (cohérent avec la caméra).
200. [ROB] `AudioContext` fermé deux fois → garde `state !== 'closed'` (vérifié).
201. [CODE] `token` documenté.
202. [ROB] Micro sélectionné introuvable → micro par défaut + toast (vérifié).

## 5. `src/editor.js` — éditeur de visages (203–248)

203. [UX] Aucun annuler/rétablir → pile d'annulation (100 étapes).
204. [UX] Ctrl+Z / Ctrl+Y / Ctrl+Maj+Z → raccourcis quand l'éditeur est ouvert.
205. [UX] Boutons ↶ / ↷ ajoutés, désactivés quand rien à annuler.
206. [UX] Une étape d'annulation par carré peint (trop fin) → une par trait.
207. [UX] « Effacer ce visage » non annulable → annulable.
208. [UX] « Copier depuis » non annulable → annulable.
209. [UX] « Auto-générer » non annulable → annulable, la confirmation le dit.
210. [UX] « Effacer » sur un visage vide créait une étape inutile → ignoré.
211. [BUG] Pas de `pointercancel` : après un geste système, le survol continuait à peindre → fin du trait.
212. [BUG] Même chose sur `lostpointercapture` → fin du trait.
213. [ROB] `setPointerCapture` pouvait lever si le pointeur avait disparu → try/catch.
214. [BUG] Le bouton du milieu peignait → seuls gauche (peindre) et droit (gommer).
215. [ROB] Canvas de taille 0 (panneau caché) → index -1, rien peint.
216. [ROB] Index hors grille → ignoré.
217. [UX] Pipette sur un carré transparent → message au lieu d'une couleur fausse.
218. [UX] Aucune utilisation au clavier → flèches, Espace/Entrée (peindre), Suppr (revenir au skin), P (pipette).
219. [UX] Curseur clavier invisible → affiché au focus, masqué au blur.
220. [UX] Focus non placé dans l'éditeur à l'ouverture → canvas focalisé.
221. [UX] Trait en cours conservé à la fermeture → réinitialisé.
222. [UX] Panneau sans rôle → `role="dialog"` + libellé.
223. [UX] Onglets sans rôle → `tablist`/`tab` + `aria-selected`.
224. [UX] Outils sans état accessible → `aria-pressed`.
225. [UX] Texte d'aide non annoncé → `aria-live="polite"`.
226. [UX] Canvas sans description → `aria-label` avec les commandes clavier.
227. [UX] Sélecteur de couleur sans libellé → ajouté.
228. [UX] Bouton fermer sans libellé → « Close the face editor », titre « (Esc) ».
229. [UX] Nuancier sans libellé → ajouté.
230. [SÉC] Options « Copier depuis » construites en `innerHTML` → `new Option()`.
231. [SÉC] Nuancier construit en `innerHTML` avec styles inline → éléments DOM, couleur validée (`HEX_RE`).
232. [CODE] `onclick =` (un seul gestionnaire, écrasable) → `addEventListener`.
233. [CODE] `querySelector` non typé (tsc) → helpers `q()` / `qa()` typés.
234. [CODE] Variable `mode` locale à la closure → champ `this.mode` (réinitialisable).
235. [CODE] Couleurs supplémentaires en dur dans une fonction → constante `EXTRA_COLOURS`.
236. [CODE] Champs non déclarés (`cursor`, `history`, `faceImage`, `_tmp`) → déclarés et typés.
237. [ROB] Onglet inconnu → repli sur le premier état.
238. [UX] Couleurs récentes mises à jour seulement au `pointerup` → aussi sur annulation du trait.
239. [UX] Toast « Undone » pour confirmer une annulation.
240. [CODE] `snapshot()` / `undo()` / `redo()` / `refreshHistory()` séparés.
241. [CODE] `refreshTools()` au lieu de `refresh()` complet au changement d'outil.
242. [ROB] Raccourcis d'annulation ignorés pendant la saisie dans un champ texte (mais pas pour couleur/case) → vérifié.
243. [UX] Style des boutons désactivés → opacité réduite.
244. [UX] Style dédié `.fe-undo`, `.fe-redo`, `.fe-copy` (largeur, ellipse) → ajouté.
245. [UX] Options du `<select>` illisibles (fond blanc sur thème sombre) → couleurs explicites.
246. [UX] Focus visible → contour turquoise.
247. [TEST] Peinture, Ctrl+Z, Ctrl+Y, Esc → test navigateur.
248. [TEST] `UndoStack` → test unitaire (limite, rétablir effacé après nouvelle action, copies profondes).

## 6. `src/undo.js`, `src/errors.js`, `src/devices.js`, `src/idb.js`, `src/timing.js` — nouveaux modules (249–275)

249. [CODE] Pas de pile d'annulation réutilisable → `UndoStack(limit)`.
250. [BUG] Instantanés partagés par référence (annuler modifiait l'historique) → instantanés sérialisés (JSON), donc indépendants.
251. [ROB] Pile illimitée → limite (100), les plus anciens supprimés.
252. [CODE] Instantané identique au précédent → non empilé.
253. [CODE] `canUndo` / `canRedo` exposés pour l'UI.
254. [CODE] Pas de type d'erreur « remplacé par une action plus récente » → `SupersededError` + `isSuperseded()`.
255. [ROB] `errorMessage()` ne lève jamais, quoi qu'on lui passe (null, objet, chaîne, Error sans message).
256. [TEST] → tests `errors.js`.
257. [CODE] Construction des menus de périphériques dupliquée → `deviceOptions()`.
258. [ROB] Périphériques sans `deviceId` ou en double → ignorés.
259. [UX] Libellés vides avant permission → « Camera 1 », « Camera 2 ».
260. [TEST] → tests `deviceOptions` (doublons, sans libellé, débranché).
261. [CODE] Message d'erreur média générique (webcam/micro) → `mediaErrorMessage`.
262. [CODE] Code IndexedDB enfoui dans `background.js` → module `idb.js` partagé (fond + skin).
263. [ROB] Pas de gestion `onblocked` (autre onglet ouvert avec une ancienne version) → rejet clair.
264. [ROB] Pas de gestion `onabort` de transaction → rejet.
265. [ROB] Erreur d'ouverture → rejet, l'app retombe sur localStorage.
266. [TEST] → aller-retour et rejet sur abandon avec un faux `indexedDB`.
267. [CODE] Choix de l'horodatage de frame noyé dans le traqueur → `timing.js` (pur, testable).
268. [CODE] `globals.d.ts` pour les globaux navigateur manquants dans les types TS.
269. [CODE] JSDoc complet sur chaque export.
270. [CODE] Aucun effet de bord à l'import (testables sous Node).
271. [CODE] `jsconfig.json` couvre ces modules.
272. [CODE] Chaque module a un en-tête expliquant son rôle.
273. [TEST] `test/small-modules.test.js` créé (9 tests).
274. [TEST] `test/robustness.test.js` créé (4 tests).
275. [DOC] README : liste des fichiers mise à jour avec ces modules.

## 7. `src/skin.js` — skins (276–298)

276. [BUG] Skin 0×0 accepté → refusé.
277. [PERF] Skin HD géant (ex. 4096²) accepté : des millions de voxels, page figée → limite 1024 px.
278. [UX] Taille refusée sans explication → `skinSizeProblem()` renvoie un message précis.
279. [TEST] → tests `skinSizeProblem` (64×64, 64×32, HD, non multiple, trop grand, vide).
280. [BUG] Stockage en localStorage : un skin HD dépassait la limite de 5 Mo → IndexedDB d'abord.
281. [ROB] IndexedDB indisponible (navigation privée) → repli localStorage.
282. [ROB] Ancien skin en localStorage → migré une fois vers IndexedDB.
283. [CODE] `storeSkin` asynchrone, retourne vrai/faux.
284. [CODE] `clearStoredSkin` asynchrone, efface les deux emplacements.
285. [ROB] `localStorage.removeItem` peut lever (stockage désactivé) → capturé.
286. [ROB] Chargement d'image sans délai : une URL qui ne répond pas bloquait → 15 s.
287. [ROB] Image interrompue au timeout continuait à charger → `img.src = ''`.
288. [ROB] Recherche par pseudo sans délai → 10 s.
289. [UX] Délai dépassé vs hors ligne : même message → messages distincts.
290. [UX] Pseudo inexistant (404) → « No Minecraft account called … ».
291. [ROB] Contexte 2D indisponible → erreur explicite.
292. [CODE] `loadImage` typé.
293. [CODE] Contexte 2D typé (tsc).
294. [SÉC] Pseudo encodé dans l'URL (`encodeURIComponent`) → vérifié.
295. [TEST] Skin en IndexedDB et pas en localStorage → test navigateur.
296. [CODE] Constantes `MAX_SKIN_WIDTH`, `LOOKUP_TIMEOUT` nommées.
297. [DOC] Commentaire sur la raison de la limite HD.
298. [DOC] Commentaire sur la migration localStorage → IndexedDB.

## 8. `src/background.js` — fond (299–316)

299. [SÉC] `bgUrl` injecté tel quel dans un `url()` CSS : un fichier de réglages modifié pouvait casser/abuser du CSS → `cssUrl()` échappe guillemets, antislashs, retours ligne.
300. [SÉC] N'importe quel schéma d'URL accepté comme fond → `safeBackgroundUrl()` : http(s), `data:image`, nos `blob:`.
301. [TEST] → tests `safeBackgroundUrl` et `cssUrl`.
302. [UX] Vidéo illisible (codec) silencieuse → `onError` → toast « essayez MP4/WebM ».
303. [UX] Image de fond introuvable silencieuse → toast.
304. [BUG] Lien vers une vidéo affiché comme image → détection par extension et `data:video`.
305. [CODE] IndexedDB local remplacé par `idb.js`.
306. [CODE] Champs typés (`url`, `blob`, `onError`).
307. [PERF] Object URL précédente libérée au remplacement → vérifié.
308. [ROB] Erreur IndexedDB au chargement → fond ignoré, pas de plantage.
309. [ROB] `clearFile` sans fichier → sans effet.
310. [CODE] `isVideo` mémorisé avec le fichier.
311. [UX] Flou/assombrissement appliqués sans reconstruire l'élément → vérifié.
312. [BUG] Fichier sans type MIME (certains .mov/.mkv sous Windows) refusé comme « pas une image ni une vidéo » → type déduit de l'extension (`typeFromName`), testé.
313. [SÉC] Le fond servi par le serveur garde son type validé (voir 47).
314. [TEST] Plages d'octets pour la vidéo de fond → test serveur.
315. [CODE] JSDoc sur les fonctions exportées.
316. [DOC] README : formats acceptés.

## 9. `src/sync.js` — lien avec OBS (317–332)

317. [ROB] `fetch('/api/state')` sans délai : serveur bloqué = « Loading… » infini → 8 s.
318. [ROB] Téléchargement du fond sans délai → 60 s.
319. [ROB] Suppression du fond sans délai → 8 s.
320. [ROB] `AbortSignal.timeout` absent sur vieux navigateurs → garde.
321. [UX] Codes de refus d'upload bruts → `uploadError()` (403, 413, 415…).
322. [TEST] → test `uploadError`.
323. [BUG] 409 (upload remplacé) affiché comme échec → ignoré.
324. [UX] Serveur injoignable → « the server is not reachable ».
325. [CODE] `deleteBackground` retourne un booléen au lieu de lever.
326. [BUG] Après une mise en veille, la reconnexion attendait la fin du backoff (jusqu'à 10 s) → reconnexion immédiate sur `online` / `visibilitychange`.
327. [BUG] Deux sockets pouvaient s'ouvrir en même temps → pas de seconde connexion pendant `CONNECTING`.
328. [CODE] `Link` acceptait seulement le vrai WebSocket → injection pour les tests.
329. [CODE] Types JSDoc du constructeur (tsc).
330. [CODE] `_retryT` déclaré.
331. [TEST] Relais WebSocket → tests serveur.
332. [DOC] JSDoc de `Link`.

## 10. `src/scene.js` — rendu (333–352)

333. [PERF] Gizmos de lumières jamais libérés au changement de lumières → `material.dispose()`.
334. [PERF] Lumières retirées sans `dispose()` → libérées.
335. [PERF] Cible des lumières directionnelles laissée dans la scène → retirée.
336. [BUG] Boîte d'ombre fixe : un modèle agrandi avait l'ombre coupée → `fitShadow()` selon l'échelle.
337. [PERF] `fitShadow` recalculait la projection à chaque appel → seulement si la taille change.
338. [BUG] Changement d'écran (DPI différent) ignoré → `watchPixelRatio`.
339. [PERF] Taille de carte d'ombre changée sans libérer l'ancienne → `map.dispose()`.
340. [PERF] Lumière ponctuelle : 6 cartes d'ombre (cube) à pleine taille → moitié de la taille.
341. [BUG] Caméra d'ombre de la lumière ponctuelle non configurée (near/far par défaut) → near 0,5, far = portée.
342. [ROB] `setCamera` acceptait n'importe quoi (NaN dans OrbitControls) → validation (3 nombres finis).
343. [BUG] Caméra placée exactement sur sa cible → direction indéfinie, refusée.
344. [CODE] `setCamera` retourne vrai/faux (repli sur le préréglage).
345. [PERF] `Color` du fond recréé à chaque curseur → un seul objet mis à jour.
346. [ROB] Perte du contexte WebGL → rendu suspendu, restauré (testé).
347. [ROB] `matchMedia().addEventListener` absent sur d'anciens navigateurs → appel optionnel, l'app continue sans suivi du DPI.
348. [CODE] Types des lumières (tsc).
349. [CODE] Géométrie de sphère des gizmos partagée et conservée (commentée).
350. [PERF] Projection de la caméra recalculée seulement si le FOV change.
351. [CODE] Commentaire du choix `decay = 0` (style Minecraft).
352. [TEST] Contexte WebGL perdu → test navigateur.

## 11. `src/model.js` — modèle voxel (353–370)

353. [PERF] Texture d'os du squelette jamais libérée à la reconstruction → `skeleton.dispose()`.
354. [BUG] Géométries de tête libérées alors qu'encore affichées (écran noir d'une frame) → libérées après remplacement.
355. [ROB] `old.parent.remove(old)` sans garde (maillage déjà détaché) → `parent?.remove`.
356. [PERF] Première expression construite au premier clignement (saccade) → `warmFaces()` préconstruit.
357. [PERF] `applyCheap()` : rugosité, ombrage, jambes, échelle sans reconstruction.
358. [PERF] Index d'os en 16 bits pour 2 os → 8 bits.
359. [CODE] Rugosité écrite sur le matériau éclairé même en mode non éclairé → seulement si éclairé.
360. [CODE] Bogue introduit par mon propre correctif lint au tour précédent → repéré avant commit (noté pour mémoire).
361. [CODE] Types (tsc).
362. [ROB] Niveau de bouche hors 0..2 → clé d'expression bornée (`faceKeyOf`), pas de géométrie fantôme en cache.
363. [CODE] Commentaire de `addElbowSkin`.
364. [TEST] Reconstructions groupées / `applyCheap` → test navigateur.
365. [ROB] Rangée du coude bornée 1–10 par la validation → vérifié.
366. [CODE] Clé de cache d'expression documentée.
367. [PERF] Matériaux partagés entre maillages → vérifié.
368. [CODE] Échelle appliquée sur la racine sans reconstruction.
369. [CODE] Jambes masquées par visibilité, pas par reconstruction.
370. [DOC] Commentaire « ce qui exige une reconstruction ».

## 12. `src/arms.js` — bras (371–388)

371. [BUG] Coude légèrement hors cadre pendant un salut de la main : bras rejeté → marge de 0,15 si épaule et poignet sont nets.
372. [TEST] → test « salut avec le coude hors cadre », vérifié par mutation (le test échoue si on retire la correction).
373. [BUG] Apparition du bras plus rapide à 144 fps qu'à 30 → `approach()`.
374. [TEST] → test « fondu identique à 30/60/144 fps ».
375. [BUG] Épaules de profil (`dx < 0.05`) : `torso.seen` restait vrai avec une cible périmée → compté comme « non vu », le corps revient au neutre.
376. [TEST] → test « épaules de profil ».
377. [CODE] `stats` jamais remis à zéro → `reset()` les réinitialise.
378. [CODE] Repères filtrés conservés après `reset()` → vidés.
379. [TEST] → test `reset()`.
380. [CODE] `filtered()` sans documentation (paraissait inutile) → documenté (diagnostic et tests).
381. [CODE] Constante `ELBOW_MARGIN` nommée.
382. [CODE] Calcul de `dy`/`dz` déplacé après la vérification (pas de calcul inutile).
383. [ROB] Visibilité minimale du coude hors cadre (0,35) → vérifiée.
384. [CODE] Types (tsc).
385. [DOC] README : salut avec coude hors cadre.
386. [CODE] Commentaires des étapes (rejet avant filtrage, fondu).
387. [ROB] Rejet de longueur d'os et de balancement avant filtrage (tour précédent) → tests conservés.
388. [TEST] Bras pendants, levés, mains → tests conservés et repassés.

## 13. `src/head.js` — tête et clignements (389–400)

389. [CODE] Hystérésis 0,12 écrite deux fois en dur → `BLINK_HYSTERESIS`.
390. [CODE] Seuil d'œil caché 0,6 en dur → `HIDDEN_EYE`.
391. [CODE] Branche de stabilisation asymétrique (difficile à vérifier) → « l'œil le moins visible copie l'autre » ; équivalence vérifiée sur une grille 21×21.
392. [PERF] Objet cible « recentrage » alloué à chaque frame → constante gelée `CENTRE`.
393. [CODE] Export hérité `PoseFilter` inutilisé → supprimé.
394. [CODE] Hystérésis initiale calculée depuis la constante.
395. [TEST] Tests de tête repassés (15).
396. [ROB] Angle NaN rejeté (tour précédent) → test conservé.
397. [ROB] Saut aberrant ignoré sauf s'il persiste 3 frames → test conservé.
398. [CODE] Exports `HIDDEN_EYE`/`BLINK_HYSTERESIS` documentés.
399. [CODE] Commentaire Kalidokit conservé avec la différence (largeur mesurée vs angle).
400. [DOC] README : clignements et œil caché.

## 14. `src/settings.js` — réglages (401–414)

401. [BUG] Minuteur de sauvegarde global partagé entre stockages : sauver dans A puis B annulait A → un minuteur par stockage.
402. [TEST] → test « deux stockages ne s'annulent pas ».
403. [SÉC] `sanitize` laissait passer n'importe quoi quand le défaut était `null` → `null` sans fonction de nettoyage.
404. [TEST] → test « chaque défaut null a une fonction de nettoyage ».
405. [CODE] Alias hérité `mergeImported` inutilisé → supprimé.
406. [CODE] Limite de 16 lumières en dur → `MAX_LIGHTS` exporté.
407. [TEST] → test « liste de lumières plafonnée ».
408. [DOC] Commentaire de `elbowRow` (« 0 = haut de l'épaule ») faux, le minimum est 1 → corrigé.
409. [CODE] `saveSettingsNow` documenté (annule la sauvegarde différée du même stockage).
410. [CODE] `saveSettings` documenté (300 ms de calme).
411. [CODE] Typedef `Settings` utilisé par `main.js`.
412. [ROB] Nombres en chaîne (`"60"`) acceptés pour les menus → test conservé.
413. [ROB] Migration v1 → v2 du seuil de clignement → test conservé.
414. [CODE] Regex de couleur partagée.

## 15. `src/ui.js` — panneau (415–424)

415. [BUG] Libellé « Elbow joint row (0 = shoulder) » alors que le minimum est 1 → « (1 = by shoulder) ».
416. [TEST] → test qui vérifie que le libellé ne cite pas de valeur sous le minimum.
417. [ROB] « Ajouter une lumière » sans limite (la validation en gardait 16 au rechargement → lumières perdues) → plafonné à `MAX_LIGHTS` avec toast.
418. [BUG] Noms de lumières en double après suppression (« Light 3 » deux fois) → premier numéro libre.
419. [PERF] Chaque changement reconstruisait immédiatement → `scheduleRebuild`.
420. [PERF] Réglages légers → `applyCheap`.
421. [CODE] Import `MAX_LIGHTS`.
422. [ROB] Contrôleurs d'options mis à jour en place (pas de réenregistrement) → vérifié.
423. [CODE] Commentaires des dossiers.
424. [ROB] `idb.js` : base ouverte après le délai d'attente (5 s) jamais refermée, ce qui bloquait les mises à jour futures → refermée aussitôt.

## 16. `src/remote.js` — interpolation OBS (425–431)

425. [BUG] `talk` (quantité 0..1) borné à ±π comme un angle → borné à 0..1.
426. [TEST] → test « talk 3 → 1, −2 → 0, 'x' → 0 ; angles toujours ±π ».
427. [BUG] Ma propre première correction cassait l'interpolation (`NUM` supprimé) → repérée par les tests existants, corrigée (`NUM = [...ANGLES, 'talk']`).
428. [CODE] `ANGLES` séparé des quantités.
429. [ROB] Messages malformés ignorés → test navigateur.
430. [CODE] Commentaire du délai adaptatif.
431. [TEST] Interpolation, arrivée irrégulière, tampon borné → tests repassés.

## 17. `src/overlay.js` — dessin de l'aperçu (432–437)

432. [CODE] `isArm` en ternaire illisible (`a >= 13 || b >= 13 ? a < 23 && b < 23 : false`) → ensemble `ARM_LINKS` ; équivalence vérifiée sur les 16 liaisons.
433. [PERF] `getContext('2d')` à chaque dessin → mémorisé par canvas (`WeakMap`).
434. [BUG] Récursion infinie introduite par mon propre remplacement automatique dans `ctx2d` → repérée à la relecture avant test, corrigée.
435. [CODE] Commentaire des couleurs (bleu = bras suivi).
436. [ROB] Canvas de largeur 0 → rien dessiné.
437. [CODE] Typage des contextes.

## 18. `src/hands.js` — mains (438–441)

438. [BUG] Sans poignets du corps et sans étiquette, la main attribuée dépendait de l'ordre de MediaPipe → départage par position dans l'image.
439. [TEST] → test « position dans l'image, pas ordre d'entrée ».
440. [CODE] Commentaire sur l'image non miroir.
441. [TEST] Tests de mains repassés (9).

## 19. `src/faces.js` — expressions (442–451)

442. [TEST] Aucun test du module → `test/faces.test.js` (7 tests).
443. [TEST] → détection des yeux et de la bouche.
444. [TEST] → visage vierge : valeurs par défaut utilisables.
445. [TEST] → skins HD : mêmes résultats à l'échelle 4.
446. [TEST] → clin d'œil par moitié, « fort » qui reprend « parle ».
447. [TEST] → le skin d'origine n'est pas modifié.
448. [TEST] → la couche externe est peinte quand elle couvre le visage.
449. [TEST] → palette triée par fréquence.
450. [UX] Aide « Talking » ne parlait que du micro alors que le visage peut aussi ouvrir la bouche → texte corrigé.
451. [TEST] → les identifiants d'états correspondent aux clés de réglages.

## 20. `src/hud.js`, `src/filters.js` (452–462)

452. [ROB] HUD : éléments absents (overlay) → accès null-safe.
453. [UX] Toasts sans annonce pour lecteur d'écran → `role="status"`, erreurs prioritaires.
454. [UX] Toasts longs disparaissant avant lecture → durée selon la longueur (≈15 caractères/s, max 12 s).
455. [UX] Jauges sans valeurs accessibles → `role="meter"` + `aria-valuenow`.
456. [PERF] `innerHTML` réécrit même identique → comparé avant.
457. [CODE] `q()` typé.
458. [BUG] `smoothstep(e0, e1)` renvoyait NaN si e0 == e1 → marche.
459. [TEST] → test smoothstep e0 == e1.
460. [CODE] `approach(dt, k)` utilisé partout pour un lissage indépendant des FPS.
461. [CODE] Filtre 1€ : garde dt ≤ 0 → vérifié.
462. [CODE] Bande morte de vitesse documentée.

## 21. `index.html` (463–476)

463. [SÉC] Aucune Content-Security-Policy → CSP stricte : pas de script inline sauf l'import map (par hash), pas d'`eval`, `object-src 'none'`, `base-uri 'none'`.
464. [SÉC] WASM MediaPipe → `'wasm-unsafe-eval'` seulement (pas `unsafe-eval`).
465. [BUG] Police d'icônes de lil-gui (data:) bloquée par la CSP → `font-src 'self' data:` (trouvé par le nouveau contrôle navigateur).
466. [TEST] Hash de l'import map qui pourrait dériver → `test/csp.test.js`.
467. [TEST] Violations CSP invisibles → le test navigateur écoute `securitypolicyviolation`.
468. [UX] Pas de meta description / theme-color / color-scheme → ajoutés.
469. [UX] Pas de `<noscript>` → message.
470. [UX] Canvas 3D sans libellé → `role="img"` + `aria-label`.
471. [UX] Statut sans libellé → ajouté.
472. [UX] Pas de style d'erreur pour le statut → pastille rouge.
473. [UX] Focus invisible → `:focus-visible`.
474. [UX] Animations malgré `prefers-reduced-motion` → transitions coupées.
475. [UX] Classe `.sr-only` pour les textes réservés aux lecteurs d'écran.
476. [UX] Styles `.fe-undo/.fe-redo/.fe-copy` absents → ajoutés.

## 22. Outillage, CI, typage (477–490)

477. [CODE] Aucun contrôle de types → `jsconfig.json` + `tsc --checkJs` (45 erreurs corrigées).
478. [CODE] `typecheck` hors de `npm run check` → ajouté.
479. [CODE] CI sans typecheck → ajouté (Node 20 et 22).
480. [CODE] Types `three` et `node` manquants → `@types/three`, `@types/node`.
481. [CODE] Dépendances jamais mises à jour → Dependabot (npm + actions).
482. [CODE] Pas de `.editorconfig` → ajouté.
483. [CODE] Pas de `.nvmrc` → Node 22.
484. [DOC] README disait Node 18 alors que `engines` exige 20 → corrigé.
485. [CODE] ESLint `no-promise-executor-return` violé (promesses `setTimeout`/`ws.on` en forme concise) → corrigé partout.
486. [CODE] `prefer-const` (test) → corrigé.
487. [CODE] Accolades manquantes autour de `ws.on` (lint) → corrigé.
488. [TEST] Faux `until(async…)` qui ne vérifiait rien → remplacé.
489. [TEST] Test navigateur : 4 contrôles d'interface ajoutés + contrôle CSP.
490. [TEST] Fausse webcam `.y4m` régénérée (visage neutre / yeux fermés) → 21/21.

## 23. Documentation (491–500)

491. [DOC] Raccourcis W, M, Esc, ? non documentés → README.
492. [DOC] Annuler/rétablir de l'éditeur → README.
493. [DOC] Peinture au clavier → README.
494. [DOC] Erreur 421 « Unknown host name » → dépannage.
495. [DOC] Utilisation depuis un autre appareil du réseau (`HOST=0.0.0.0`, webcam seulement en localhost/https) → dépannage.
496. [DOC] « Ce navigateur ne peut pas dessiner la 3D » → dépannage.
497. [DOC] `npm run test:coverage` et typecheck → section Développement.
498. [DOC] Liste de ce que couvrent les tests → mise à jour.
499. [DOC] Horodatage à la capture → « How tracking works ».
500. [DOC] Ce fichier : chaque point relié à sa correction et à son test.

---

## Limites assumées (non corrigées, et pourquoi)

Ces points ne sont pas dans la liste ci-dessus, parce que je ne peux pas les « corriger »
honnêtement :

- **Grand sourire + regard vers le bas = clignement.** Sur la photo test, aucune mesure ne
  distingue ce cas des yeux fermés (score 0,77, forme de l'œil 0,05, regard, plissement).
  Ajouter une règle « sourire → pas de clignement » casserait les vrais clignements en
  souriant. C'est documenté dans le README. Un vrai correctif demanderait des données vidéo étiquetées.
- **Inférence dans un Web Worker** (comme XR Animator). C'est une refonte du pipeline et de son
  horodatage. Le gain se mesure sur une vraie webcam, pas dans le sandbox (1,8 fps en CPU
  logiciel).
- **Doigts.** Le bras Minecraft n'a pas de doigts : la main ne fait que tourner l'avant-bras.
- **Palette HD** : `facePalette` échantillonne un texel par pixel Minecraft. C'est voulu, car
  l'éditeur peint par pixel Minecraft.

## Suite : interface en français

L'ancienne limite « Interface en anglais » est levée. L'application est désormais en
français par défaut, et l'anglais reste disponible.

- **Mécanisme** (`src/i18n.js`) :
  - le texte anglais sert de clé (`T('…')`), et `src/i18n-fr.js` contient les 360 traductions ;
  - les paramètres sont nommés (`{error}`, `{n}`…), donc l'ordre des mots est libre en français ;
  - une traduction manquante retombe sur l'anglais : aucun libellé n'est jamais vide ;
  - les espaces insécables avant `: ; ? ! »` sont ajoutées automatiquement.
- **Choix de la langue** :
  - menu *🌐 Langue / Language* en haut du panneau, qui enregistre les réglages puis recharge la page ;
  - `?lang=en` ou `?lang=fr` force une langue sans changer le choix enregistré ;
  - `<html lang>` suit la langue choisie (lecteurs d'écran, césure).
- **Couverture** :
  - le panneau : dossiers, contrôles et options des menus (les valeurs ne changent pas) ;
  - les messages : ligne d'état, notifications, confirmations, erreurs (skins, webcam, micro,
    arrière-plan, fichiers de réglages, stockage IndexedDB, serveur) ;
  - l'éditeur de visages, avec ses `title` et `aria-label` ;
  - la page statique : jauge, glisser-déposer, libellés d'accessibilité ;
  - le compteur d'images/s : chiffres à virgule (`num()`) ;
  - les noms des lumières par défaut ;
  - la console du serveur, `start.bat` (avec `chcp 65001` pour les accents) et le README ;
  - la page 421 est bilingue.
- **Phrases entières plutôt qu'assemblées** :
  - « Webcam introuvable », « Micro introuvable » ;
  - « Le suivi du corps a planté » ;
  - « Caméra enregistrée (non branchée) ».

  L'ancien code construisait ces phrases (`${what} not found`), ce qui ne se traduit pas
  (genre et accord en français).
- **Sécurité** : les textes injectés dans le HTML de l'éditeur passent par `esc()`, même s'il
  s'agit de nos propres traductions.
- **Mise en page** :
  - le panneau passe de 320 à 370 px en français, après vérification sur captures d'écran ;
  - les libellés trop longs ont été raccourcis pour qu'aucun menu ne soit tronqué.
- **Tests** : `test/i18n.test.js` (8 tests) échoue si :
  - un texte affiché n'a pas de traduction ;
  - une traduction n'est plus utilisée ;
  - les `{paramètres}` diffèrent ;
  - un `T()` reçoit autre chose qu'un littéral (marquer `i18n-dynamic` sinon) ;
  - deux options d'un même menu se retrouvent avec le même libellé français.

  Le test navigateur vérifie l'interface française par défaut et l'anglais avec `?lang=en`.

