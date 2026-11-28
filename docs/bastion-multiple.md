# Plusieurs Bastions

- **Nouveau Bastion** crée un trésor, un coffre, des salles et un personnel indépendants. L’option de copie reprend uniquement les définitions du catalogue de salles.
- **Accès** permet au MJ d’ouvrir un Bastion à toute l’aventure ou de le réserver aux comptes cochés. Sans préférence, un joueur ouvre d’abord un Bastion auquel il est affecté. Son choix manuel reste mémorisé tant qu’il y a accès.
- Le Bastion historique reste dans `bastion/main` et garde ses cotisations. Sans configuration d’accès, il reste ouvert à l’aventure. Aucune migration des ressources.
- Le Mur et le Marché sont communs. Les mouvements d’objets du coffre sont réservés au MJ, conformément aux droits d’écriture du document Bastion ; un joueur affecté peut verser/retirer de l’or et cotiser.

## Mise en ligne

Publier les ajouts Bastion de [firestore-rules.md](firestore-rules.md) **avant** de déployer le code. Si les règles de production diffèrent de ce fichier, y reporter les ajouts sans écraser les autres règles. Aucun index composite n’est nécessaire : les cotisations d’un Bastion secondaire sont écoutées par égalité sur `bastionId`.

Vérification locale : scénario avec un MJ et deux comptes joueurs, création et révocation d’un Bastion, refus d’accès à un Bastion non attribué, cotisation et transfert atomiques, puis sauvegarde/restauration de l’aventure.
