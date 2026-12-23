# Relais direct de la table (Realtime Database)

Base : `le-grand-jdr-default-rtdb`, Belgique (europe-west1), forfait gratuit.
Adresse dans `assets/js/config/firebase-config.js` (`realtimeUrl`).

## Pourquoi

Firestore facture chaque pion modifié à **chaque** personne qui l'écoute, plus la
lecture de l'aventure faite par les règles. Une action coûte donc une dizaine de
lectures à cinq. Realtime Database ne facture pas les lectures.

## Comment

1. Toutes les écritures vont dans **Firestore**, avec ses règles. Il reste la
   seule source de vérité.
2. Dès qu'un joueur est à la table, le navigateur du MJ recopie les pions de la
   scène partagée et tous les PJ dans `tables/{clé}`. Il les reçoit déjà : pas de
   requête de plus, sauf la scène si elle a changé depuis l'ouverture.
3. Les joueurs suivent `tables/{clé}` et ferment leur écoute Firestore des pions.
4. Le relais s'efface dès que le MJ se déconnecte (`onDisconnect`). La base ne
   contient rien entre deux séances, et rien d'unique pendant une séance.

| Situation | Effet |
|---|---|
| Pas de MJ, règles absentes, réseau qui bloque, quota atteint | Le joueur écoute Firestore, comme avant |
| Le MJ recharge sa page | 2 s d'attente, Firestore, puis retour au relais |
| Le MJ ouvre une fiche ou le Bestiaire | Le relais continue 5 minutes |
| Le MJ masque l'onglet de la table | Le relais continue |
| Le joueur a sa propre scène | Firestore pour lui seul |
| Une écriture confirmée ne revient pas en 6 s | Firestore pendant 2 minutes |
| Connexion du MJ perdue brutalement | Jusqu'à 1 minute sans mise à jour pour qui n'agit pas |

Couper le relais : `realtimeUrl = ''`.

Fichiers : `data/direct-table.js` (logique pure, testée),
`features/vtt/vtt-direct.js` (branchement), `config/realtime.js` (connexion).
Dans la console du navigateur d'un joueur : `[vtt] Pions reçus par …`.

## Sécurité

Ces règles ne peuvent pas vérifier l'appartenance à une aventure. L'accès repose
sur une clé aléatoire de 256 bits :

- créée à chaque ouverture de la table par le MJ, et dès qu'un membre est retiré ;
- rangée dans `vtt/session`, que seuls les membres lisent et que seul le MJ écrit ;
- jamais listable : `tables` n'est pas lisible, seulement `tables/{clé}`.

Seul l'auteur d'une table peut y écrire. Un joueur ignore une table dont `gm`
n'est pas celui annoncé dans la séance. Les pions relayés sont déjà lisibles par
tous les membres dans Firestore ; les jets cachés n'y passent jamais.

## Règles à publier

Console Firebase → Realtime Database → Règles :

```json
{
  "rules": {
    ".read": false,
    ".write": false,
    "tables": {
      "$key": {
        ".read": "auth != null && $key.length === 64",
        ".write": "auth != null && $key.length === 64 && (!data.exists() || data.child('gm').val() === auth.uid) && (!newData.exists() || newData.child('gm').val() === auth.uid)",
        ".validate": "newData.hasChildren(['gm', 'scene'])",
        "gm": { ".validate": "newData.val() === auth.uid" },
        "scene": { ".validate": "newData.isString() && newData.val().length <= 200" },
        "pawns": {
          "$pawn": {
            "$field": { ".validate": "newData.isString() && newData.val().length <= 500000" }
          }
        },
        "$other": { ".validate": false }
      }
    }
  }
}
```

Aucune règle Firestore ne change. L'ordre n'a pas d'importance : sans ces règles,
le MJ renonce au relais après trois refus et personne ne voit de différence.

## Limites du forfait gratuit

100 connexions simultanées et 10 Go téléchargés par mois. Au-delà, Google coupe
Realtime Database jusqu'au mois suivant : les tables repassent sur Firestore.
Un déplacement envoie une centaine d'octets par joueur.
