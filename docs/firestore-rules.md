# Règles Firestore

À publier dans la console Firebase (Firestore › Règles) : copier **tout le bloc ci-dessous** avec son bouton « copier » (sans les lignes ```).

```js
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function isLoggedIn() { return request.auth != null; }
    function currentProfile() {
      return get(/databases/$(database)/documents/users/$(request.auth.uid)).data;
    }
    function isAdmin() {
      return isLoggedIn() && currentProfile().isAdmin == true;
    }
    function isPremiumProfile(profile) {
      return profile.get("isAdmin", false) == true ||
             profile.get("premium", false) == true ||
             profile.get("plan", "") == "premium" ||
             (
               profile.get("premiumUntil", null) is timestamp &&
               profile.get("premiumUntil", request.time) > request.time
             ) ||
             profile.get("subscription", {}).get("status", "") in ["active", "trialing", "paid", "manual"];
    }
    function isCurrentUserPremium() {
      return isLoggedIn() && isPremiumProfile(currentProfile());
    }
    function freeFeatureKeys() {
      // Miroir de FREE_FEATURES (shared/features.js).
      return ["characters", "story", "agenda", "bestiaire", "npcs", "vtt", "recettes"];
    }
    function premiumAdventureFields() {
      return ["premiumAccess", "premiumOwnerUid", "premiumGrantedAt", "plan"];
    }
    function vttAdvancedFields() {
      return ["fogEnabled", "walls", "lightSources", "fogOps"];
    }
    function isPremiumAdventureData(data) {
      return data.get("premiumAccess", false) == true ||
             (
               data.keys().hasAny(["createdBy"]) &&
               exists(/databases/$(database)/documents/users/$(data.createdBy)) &&
               isPremiumProfile(get(/databases/$(database)/documents/users/$(data.createdBy)).data)
             );
    }
    function isPremiumAdventure(adventureId) {
      return isPremiumAdventureData(get(/databases/$(database)/documents/adventures/$(adventureId)).data);
    }
    function adventureCreatePlanAllowed(data) {
      return isAdmin() ||
             (
               data.get("premiumAccess", false) == false &&
               !data.keys().hasAny(["premiumOwnerUid", "premiumGrantedAt", "plan"])
             ) ||
             (
               isCurrentUserPremium() &&
               data.get("premiumAccess", false) == true &&
               data.get("premiumOwnerUid", "") == request.auth.uid
             );
    }
    function adventureCreateFeaturesAllowed(data) {
      return !data.keys().hasAny(["enabledFeatures"]) ||
             data.enabledFeatures.hasOnly(freeFeatureKeys()) ||
             isCurrentUserPremium();
    }
    function adventurePremiumFieldsUpdateAllowed(before, after) {
      return !after.diff(before).affectedKeys().hasAny(premiumAdventureFields()) ||
             isAdmin() ||
             (
               isCurrentUserPremium() &&
               after.get("premiumAccess", false) == true &&
               after.get("premiumOwnerUid", "") == request.auth.uid
             );
    }
    function adventureFeatureUpdateAllowed(before, after) {
      return !after.diff(before).affectedKeys().hasAny(["enabledFeatures"]) ||
             !after.keys().hasAny(["enabledFeatures"]) ||
             after.enabledFeatures.hasOnly(freeFeatureKeys()) ||
             isPremiumAdventureData(before) ||
             isPremiumAdventureData(after);
    }
    function adventureAdminUpdateAllowed(before, after) {
      return isAdmin() ||
             (
               adventurePremiumFieldsUpdateAllowed(before, after) &&
               adventureFeatureUpdateAllowed(before, after)
             );
    }
    function premiumFeatureAllowed(adventureId) {
      return inAdventure(adventureId) && isPremiumAdventure(adventureId);
    }
    function premiumFeatureWriteAllowed(adventureId) {
      return isAdvAdmin(adventureId) && isPremiumAdventure(adventureId);
    }
    function hasEmailAccess(data) {
      return isLoggedIn() &&
             request.auth.token.email != null &&
             // ÉTAPE 2 e-mail (docs/audit-technique-2026-12.md, B3) : décommenter quand
             // les comptes e-mail + mot de passe ont confirmé leur adresse.
             // PRÉREQUIS CÔTÉ CLIENT : la liste des aventures (core/adventure.js,
             // core/init.js) lance la requête « accessEmails contient mon e-mail » dans
             // un Promise.all ; refusée, elle ferait perdre la liste entière, y compris
             // les aventures où le joueur est inscrit par uid. La rendre tolérante
             // (allSettled / ne pas la lancer si l'adresse n'est pas confirmée) AVANT.
             // Décommenter aussi les 3 lignes d'invitation plus bas (hasEmailInvite,
             // isInviteAccept, isInviteDecline).
             // request.auth.token.email_verified == true &&
             data.keys().hasAny(["accessEmails"]) &&
             request.auth.token.email in data.accessEmails;
    }
    function isUserSelfCreate(uid) {
      return isLoggedIn() &&
             uid == request.auth.uid &&
             request.resource.data.keys().hasOnly(["uid", "email", "pseudo", "isAdmin", "createdAt"]) &&
             request.resource.data.uid == request.auth.uid &&
             request.resource.data.email == request.auth.token.email &&
             (
               !request.resource.data.keys().hasAny(["isAdmin"]) ||
               request.resource.data.isAdmin == false
             );
    }
    function isUserSelfUpdate(uid) {
      return isLoggedIn() &&
             uid == request.auth.uid &&
             request.resource.data.diff(resource.data).affectedKeys().hasOnly(["email", "pseudo", "avatarIcon"]);
    }
    function hasPreviousUid(uid) {
      let profile = currentProfile();
      return profile.keys().hasAny(["previousUids"]) &&
             profile.previousUids.hasAny([uid]) &&
             request.auth.token.email != null &&
             // ÉTAPE 2 e-mail (docs/audit-technique-2026-12.md, B3) : décommenter quand
             // les comptes e-mail + mot de passe ont confirmé leur adresse.
             // request.auth.token.email_verified == true &&
             get(/databases/$(database)/documents/users/$(uid)).data.email == request.auth.token.email;
    }
    function hasPreviousUidAccess(data) {
      let profile = currentProfile();
      return profile.keys().hasAny(["previousUids"]) &&
             (
               data.accessList.hasAny(profile.previousUids) ||
               data.players.hasAny(profile.previousUids) ||
               data.admins.hasAny(profile.previousUids)
             );
    }
    // Auto-rattachement de compte : un membre invité (par email ou via un ancien
    // uid) peut UNIQUEMENT s'ajouter lui-même à accessList + players. Le diff est
    // borné à ces deux clés via hasOnly → `admins` et `accessEmails` sont garantis
    // INCHANGÉS. Sans cette borne, un invité email pouvait se promouvoir MJ en
    // s'ajoutant à `admins` (les anciennes clauses hasAll n'empêchaient que le
    // retrait, pas l'ajout). Re-grader un MJ reste réservé à un admin existant.
    function isAccountSelfRepair(before, after) {
      return isLoggedIn() &&
             (hasEmailAccess(before) || hasPreviousUidAccess(before)) &&
             after.diff(before).affectedKeys().hasOnly(["accessList", "players"]) &&
             after.accessList.hasAll(before.accessList) &&
             after.accessList.hasAny([request.auth.uid]) &&
             after.players.hasAll(before.players);
    }
    // Fusion self-service d'un compte fantome : si un joueur revient avec un nouvel
    // uid mais que l'ancien uid porte exactement le meme email dans memberProfiles,
    // il peut remplacer CET ancien uid par son uid courant. La cle lastSelfRelink
    // rend l'ancien uid explicite pour que la regle puisse tout borner.
    function isSameEmailSelfRelink(before, after) {
      let marker = after.get("lastSelfRelink", {});
      let oldUid = marker.get("from", "");
      return isLoggedIn() &&
             request.auth.token.email != null &&
             // ÉTAPE 2 e-mail (docs/audit-technique-2026-12.md, B3) : décommenter quand
             // les comptes e-mail + mot de passe ont confirmé leur adresse.
             // request.auth.token.email_verified == true &&
             marker.keys().hasOnly(["from", "to", "email", "at"]) &&
             marker.get("to", "") == request.auth.uid &&
             marker.get("email", "") == request.auth.token.email &&
             oldUid is string &&
             oldUid != request.auth.uid &&
             (
               before.accessList.hasAny([oldUid]) ||
               before.players.hasAny([oldUid]) ||
               before.admins.hasAny([oldUid])
             ) &&
             before.get("memberProfiles", {}).keys().hasAny([oldUid]) &&
             before.get("memberProfiles", {})[oldUid].email == request.auth.token.email &&
             after.diff(before).affectedKeys().hasOnly([
               "accessList", "players", "admins", "accessEmails",
               "memberProfiles", "accountRelinks", "lastSelfRelink"
             ]) &&
             before.accessList.toSet().difference(after.accessList.toSet()).hasOnly([oldUid]) &&
             after.accessList.toSet().difference(before.accessList.toSet()).hasOnly([request.auth.uid]) &&
             before.players.toSet().difference(after.players.toSet()).hasOnly([oldUid]) &&
             after.players.toSet().difference(before.players.toSet()).hasOnly([request.auth.uid]) &&
             before.admins.toSet().difference(after.admins.toSet()).hasOnly([oldUid]) &&
             after.admins.toSet().difference(before.admins.toSet()).hasOnly([request.auth.uid]) &&
             after.accessEmails.hasAll(before.accessEmails) &&
             request.auth.token.email in after.accessEmails &&
             after.get("accountRelinks", {})[oldUid] == request.auth.uid &&
             after.get("memberProfiles", {}).diff(before.get("memberProfiles", {}))
               .affectedKeys().hasOnly([oldUid, request.auth.uid]) &&
             after.get("memberProfiles", {}).keys().hasAny([request.auth.uid]) &&
             after.get("memberProfiles", {})[request.auth.uid].email == request.auth.token.email;
    }
    // Invitation en attente : l'utilisateur est invité (email dans invitedEmails)
    // mais pas encore membre. Sert à autoriser get/list pour afficher l'invitation.
    function hasEmailInvite(data) {
      return isLoggedIn() &&
             request.auth.token.email != null &&
             // ÉTAPE 2 e-mail : décommenter AVEC hasEmailAccess (sinon un compte à
             // l'adresse non confirmée peut encore s'inscrire par invitation, et
             // l'acceptation l'ajoute à accessList pour de bon).
             // request.auth.token.email_verified == true &&
             data.keys().hasAny(["invitedEmails"]) &&
             request.auth.token.email in data.invitedEmails;
    }
    // Accepter une invitation : l'invité déplace SON email invitedEmails→accessEmails
    // et s'ajoute à accessList + players. Le diff est borné à ces 4 clés (admins et
    // le reste INCHANGÉS), et les bornes de taille empêchent d'ajouter des tiers :
    // il ne peut ajouter que son propre email (raw+lower ⇒ +2 max) et son uid (+1).
    function isInviteAccept(before, after) {
      return isLoggedIn() &&
             request.auth.token.email != null &&
             // ÉTAPE 2 e-mail : décommenter AVEC hasEmailAccess (sinon un compte à
             // l'adresse non confirmée peut encore s'inscrire par invitation, et
             // l'acceptation l'ajoute à accessList pour de bon).
             // request.auth.token.email_verified == true &&
             request.auth.token.email in before.invitedEmails &&
             after.diff(before).affectedKeys().hasOnly(["invitedEmails", "accessEmails", "accessList", "players", "memberProfiles"]) &&
             !(request.auth.token.email in after.invitedEmails) &&
             after.accessEmails.hasAll(before.accessEmails) &&
             request.auth.token.email in after.accessEmails &&
             after.accessEmails.size() <= before.accessEmails.size() + 2 &&
             after.accessList.hasAll(before.accessList) &&
             request.auth.uid in after.accessList &&
             after.accessList.size() <= before.accessList.size() + 1 &&
             after.players.hasAll(before.players) &&
             // Profils dénormalisés : l'invité ne touche QUE sa propre entrée (uid).
             after.get("memberProfiles", {}).diff(before.get("memberProfiles", {}))
               .affectedKeys().hasOnly([request.auth.uid]);
    }
    // Rejoindre par lien (core/invite-link.js). Le MJ dépose inviteLink {token, expiresAt}
    // sur l'aventure. Le joueur prouve qu'il a le lien en recopiant le jeton dans SA
    // propre entrée memberProfiles : jamais dans un champ partagé, sinon la preuve du
    // premier arrivé servirait aux suivants. Il ne peut ajouter que lui-même, en joueur.
    function isInviteLinkJoin(before, after) {
      let link = before.get("inviteLink", {});
      let me = after.get("memberProfiles", {}).get(request.auth.uid, {});
      return isLoggedIn() &&
             link.get("token", "") is string &&
             link.get("token", "").size() == 32 &&
             link.get("expiresAt", null) is timestamp &&
             link.expiresAt > request.time &&
             me.get("invite", "") == link.token &&
             after.diff(before).affectedKeys().hasOnly(["accessList", "players", "memberProfiles"]) &&
             !(request.auth.uid in before.accessList) &&
             after.accessList.hasAll(before.accessList) &&
             request.auth.uid in after.accessList &&
             after.accessList.size() == before.accessList.size() + 1 &&
             after.players.hasAll(before.players) &&
             after.players.toSet().difference(before.players.toSet()).hasOnly([request.auth.uid]) &&
             after.get("memberProfiles", {}).diff(before.get("memberProfiles", {}))
               .affectedKeys().hasOnly([request.auth.uid]);
    }
    // Self-heal du profil dénormalisé : un membre (dans accessList ou admins) écrit
    // UNIQUEMENT sa propre entrée memberProfiles (pseudo à jour). Permet d'afficher
    // les vrais pseudos côté MJ non super-admin sans lire users/{uid}.
    function isMemberProfileSelfUpdate(before, after) {
      return isLoggedIn() &&
             (before.accessList.hasAny([request.auth.uid]) || before.admins.hasAny([request.auth.uid])) &&
             after.diff(before).affectedKeys().hasOnly(["memberProfiles"]) &&
             after.get("memberProfiles", {}).diff(before.get("memberProfiles", {}))
               .affectedKeys().hasOnly([request.auth.uid]);
    }
    // Quitter une aventure : un membre (non créateur) se retire LUI-MÊME —
    // uniquement son uid des listes et son email de accessEmails + son entrée
    // memberProfiles. Ne peut pas retirer autrui ni le créateur.
    function isSelfLeave(before, after) {
      return isLoggedIn() &&
             request.auth.uid != before.createdBy &&
             after.diff(before).affectedKeys().hasOnly(["accessList", "players", "admins", "accessEmails", "memberProfiles"]) &&
             before.accessList.hasAll(after.accessList) &&
             !(request.auth.uid in after.accessList) &&
             before.accessList.toSet().difference(after.accessList.toSet()).hasOnly([request.auth.uid]) &&
             before.players.hasAll(after.players) &&
             before.players.toSet().difference(after.players.toSet()).hasOnly([request.auth.uid]) &&
             before.admins.hasAll(after.admins) &&
             before.admins.toSet().difference(after.admins.toSet()).hasOnly([request.auth.uid]) &&
             before.accessEmails.hasAll(after.accessEmails) &&
             !(request.auth.token.email in after.accessEmails) &&
             after.accessEmails.size() >= before.accessEmails.size() - 2 &&
             before.get("memberProfiles", {}).diff(after.get("memberProfiles", {}))
               .affectedKeys().hasOnly([request.auth.uid]);
    }
    // Refuser une invitation : l'invité retire simplement son email de invitedEmails.
    function isInviteDecline(before, after) {
      return isLoggedIn() &&
             request.auth.token.email != null &&
             // ÉTAPE 2 e-mail : décommenter AVEC hasEmailAccess (sinon un compte à
             // l'adresse non confirmée peut encore s'inscrire par invitation, et
             // l'acceptation l'ajoute à accessList pour de bon).
             // request.auth.token.email_verified == true &&
             request.auth.token.email in before.invitedEmails &&
             after.diff(before).affectedKeys().hasOnly(["invitedEmails"]) &&
             !(request.auth.token.email in after.invitedEmails);
    }
    function isCharacterUidSelfRepair(before, after) {
      return isLoggedIn() &&
             hasPreviousUid(before.uid) &&
             after.diff(before).affectedKeys().hasOnly(["uid"]) &&
             after.uid == request.auth.uid;
    }
    function isCharacterUidSameEmailRelink(adventureId, before, after) {
      let adv = get(/databases/$(database)/documents/adventures/$(adventureId)).data;
      let marker = adv.get("lastSelfRelink", {});
      return isLoggedIn() &&
             request.auth.token.email != null &&
             marker.get("from", "") == before.uid &&
             marker.get("to", "") == request.auth.uid &&
             marker.get("email", "") == request.auth.token.email &&
             after.diff(before).affectedKeys().hasOnly(["uid"]) &&
             after.uid == request.auth.uid;
    }
    // Quota : chaque get() d'une règle est une lecture facturée (mise en cache pour
    // la seule requête en cours). Le doc aventure est lu de toute façon ; isAdmin()
    // lit en plus users/{uid}. Il est donc évalué EN DERNIER : un membre court-circuite
    // avant, sans cette lecture. Résultat booléen identique (le OU est commutatif, et
    // `error || true` vaut true pour un super-admin hors aventure).
    function inAdventure(adventureId) {
      let adv = get(/databases/$(database)/documents/adventures/$(adventureId)).data;
      return isLoggedIn() &&
        (
          adv.admins.hasAny([request.auth.uid]) ||
          adv.accessList.hasAny([request.auth.uid]) ||
          hasEmailAccess(adv) ||
          isAdmin()
        );
    }
    function isAdvAdmin(adventureId) {
      return (isLoggedIn() &&
          get(/databases/$(database)/documents/adventures/$(adventureId))
            .data.admins.hasAny([request.auth.uid])) ||
        isAdmin();
    }
    function ownsAdventureCharacter(adventureId, charId) {
      return isLoggedIn() &&
             charId is string &&
             exists(/databases/$(database)/documents/adventures/$(adventureId)/characters/$(charId)) &&
             get(/databases/$(database)/documents/adventures/$(adventureId)/characters/$(charId)).data.uid == request.auth.uid;
    }
    function canControlAdventureCharacter(adventureId, charId) {
      return isAdvAdmin(adventureId) ||
             (inAdventure(adventureId) &&
              charId is string &&
              exists(/databases/$(database)/documents/adventures/$(adventureId)/characters/$(charId)) &&
              (
                get(/databases/$(database)/documents/adventures/$(adventureId)/characters/$(charId)).data.uid == request.auth.uid ||
                get(/databases/$(database)/documents/adventures/$(adventureId)/characters/$(charId)).data
                  .get("controlDelegates", []).hasAny([request.auth.uid])
              ));
    }
    function canUseBastion(adventureId, bastionId) {
      let directory = /databases/$(database)/documents/adventures/$(adventureId)/bastionDirectory/main;
      return isAdvAdmin(adventureId) || (inAdventure(adventureId) && (
        (!exists(directory) && bastionId == 'main') ||
        (exists(directory) && bastionMemberAccess(get(directory).data, bastionId))
      ));
    }
    function bastionMemberAccess(directory, bastionId) {
      let access = directory.get('access', {}).get(bastionId, {});
      return access.get('open', false) == true || request.auth.uid in access.get('members', []);
    }

    // Transfert d'or Bastion ↔ personnage : les deux soldes doivent être écrits
    // dans la même transaction. Le marqueur identique sur les deux documents lie
    // les écritures et interdit qu'un crédit personnage survive sans débit du trésor.
    function bastionGoldTransferAllowed(adventureId, bastionId, before, after) {
      let transfer = after.get('lastGoldTransfer', {});
      let charId = transfer.get('charId', '');
      let charPath = /databases/$(database)/documents/adventures/$(adventureId)/characters/$(charId);
      let beforeOr = before.get('or', 0);
      let afterOr = after.get('or', 0);
      let charTransfer = getAfter(charPath).data.get('bastionGoldTransfer', {});
      return inAdventure(adventureId) &&
        charId is string &&
        charId != '' &&
        exists(charPath) &&
        existsAfter(charPath) &&
        canControlAdventureCharacter(adventureId, charId) &&
        after.diff(before).affectedKeys().hasOnly(['or', 'historique', 'lastGoldTransfer']) &&
        transfer.get('id', '') is string &&
        transfer.get('id', '') != '' &&
        transfer.get('id', '') != before.get('lastGoldTransfer', {}).get('id', '') &&
        transfer.get('uid', '') == request.auth.uid &&
        transfer.get('bastionId', 'main') == bastionId &&
        transfer.get('amount', 0) is int &&
        transfer.get('amount', 0) > 0 &&
        transfer.get('amount', 0) <= 1000000 &&
        transfer.get('bastionBefore', -1) == beforeOr &&
        transfer.get('bastionAfter', -1) == afterOr &&
        afterOr >= 0 &&
        (
          (transfer.get('direction', '') == 'deposit' && afterOr == beforeOr + transfer.amount) ||
          (transfer.get('direction', '') == 'withdraw' && beforeOr >= transfer.amount && afterOr == beforeOr - transfer.amount)
        ) &&
        after.get('historique', []) is list &&
        after.historique.size() > 0 &&
        after.historique.size() <= 30 &&
        after.historique[0].get('transferId', '') == transfer.id &&
        getAfter(charPath).data.diff(get(charPath).data).affectedKeys()
          .hasOnly(['compte', 'bastionGoldTransfer']) &&
        getAfter(charPath).data.get('compte', {}) != get(charPath).data.get('compte', {}) &&
        charTransfer.get('id', '') == transfer.id &&
        charTransfer.get('uid', '') == request.auth.uid &&
        charTransfer.get('bastionId', 'main') == bastionId &&
        charTransfer.get('charId', '') == charId &&
        charTransfer.get('amount', 0) == transfer.amount &&
        charTransfer.get('direction', '') == transfer.direction;
    }

    // Dépôt d'objet uniquement : le coffre conserve ses lignes existantes et
    // ajoute la copie d'un objet retiré de la fiche dans la même transaction.
    function bastionItemDepositAllowed(adventureId, before, after) {
      let deposit = after.get('lastItemDeposit', {});
      let charId = deposit.get('charId', '');
      let charPath = /databases/$(database)/documents/adventures/$(adventureId)/characters/$(charId);
      let chest = before.get('coffre', []);
      let nextChest = after.get('coffre', []);
      let history = before.get('historique', []);
      let nextHistory = after.get('historique', []);
      return after.diff(before).affectedKeys().hasOnly(['coffre', 'historique', 'lastItemDeposit']) &&
        deposit.get('id', '') is string && deposit.id != '' &&
        deposit.id != before.get('lastItemDeposit', {}).get('id', '') &&
        deposit.get('uid', '') == request.auth.uid &&
        deposit.get('amount', 0) is int && deposit.amount > 0 &&
        deposit.get('sourceIndex', -1) is int && deposit.sourceIndex >= 0 &&
        charId is string && charId != '' && canControlAdventureCharacter(adventureId, charId) &&
        nextChest is list && nextChest.size() == chest.size() + 1 &&
        nextHistory is list && nextHistory.size() > 0 &&
        nextHistory[0].get('transferId', '') == deposit.id && nextHistory[0].get('type', '') == 'depot_item' &&
        nextHistory[0].get('msg', '').size() <= 280 &&
        nextHistory == [nextHistory[0]].concat(history.size() > 29 ? history[0:29] : history) &&
        bastionItemDepositContentAllowed(get(charPath).data, getAfter(charPath).data, deposit, chest, nextChest);
    }
    function bastionItemDepositContentAllowed(before, after, deposit, chest, nextChest) {
      let inventory = before.get('inventaire', []);
      let nextInventory = after.get('inventaire', []);
      let index = deposit.sourceIndex;
      let entry = nextChest[chest.size()];
      let item = inventory[index];
      return nextInventory is list &&
        after.diff(before).affectedKeys().hasOnly(['inventaire', 'inventoryHistory', 'equipement', 'statsBonus']) &&
        nextChest == chest.concat([entry]) &&
        entry.keys().hasOnly(['id', 'nom', 'emoji', 'quantite', 'source', 'weekAdded', 'originalItem']) &&
        entry.get('id', '') == deposit.id && entry.get('quantite', 0) == deposit.amount &&
        entry.get('nom', '') != '' && entry.nom == item.get('nom', '') &&
        entry.get('source', '').size() <= 100 && entry.get('emoji', '').size() <= 32 &&
        entry.get('originalItem', {}) is map && entry.originalItem.get('qte', 0) == 1 &&
        entry.originalItem.diff(item).affectedKeys().hasOnly(['qte']) &&
        bastionItemDepositDebitAllowed(inventory, nextInventory, index, item, deposit.amount);
    }
    function bastionItemDepositDebitAllowed(before, after, index, item, amount) {
      let rawQty = item.get('qte', null);
      let qty = rawQty == null || rawQty == '' ? 1 : int(rawQty);
      let prefix = index == 0 ? [] : before[0:index];
      let suffix = index + 1 == before.size() ? [] : before[index + 1:before.size()];
      return (qty == 1 && before.size() - after.size() == amount &&
          before.removeAll([item]) == after.removeAll([item])) ||
        (qty > 1 && amount <= qty && (
          (qty == amount && after == prefix.concat(suffix)) ||
          (qty > amount && after.size() == before.size() &&
            after[index].get('qte', 0) == qty - amount &&
            after[index].diff(item).affectedKeys().hasOnly(['qte']) &&
            after == prefix.concat([after[index]]).concat(suffix))
        ));
    }

    // Retrait d'objet : une ligne du coffre perd `amount` unités (disparaît à zéro)
    // et la fiche reçoit autant de copies unitaires de l'objet d'origine, dans la
    // même transaction. Le marqueur lastItemWithdraw désigne la ligne (id + index).
    function bastionItemWithdrawAllowed(adventureId, before, after) {
      let withdraw = after.get('lastItemWithdraw', {});
      let charId = withdraw.get('charId', '');
      let charPath = /databases/$(database)/documents/adventures/$(adventureId)/characters/$(charId);
      let chest = before.get('coffre', []);
      let index = withdraw.get('chestIndex', -1);
      let history = before.get('historique', []);
      let nextHistory = after.get('historique', []);
      return after.diff(before).affectedKeys().hasOnly(['coffre', 'historique', 'lastItemWithdraw']) &&
        withdraw.get('id', '') is string && withdraw.id != '' &&
        withdraw.id != before.get('lastItemWithdraw', {}).get('id', '') &&
        withdraw.get('uid', '') == request.auth.uid &&
        withdraw.get('amount', 0) is int && withdraw.amount > 0 &&
        index is int && index >= 0 && index < chest.size() &&
        chest[index].get('id', '') == withdraw.get('entryId', '') &&
        charId is string && charId != '' && canControlAdventureCharacter(adventureId, charId) &&
        nextHistory is list && nextHistory.size() > 0 &&
        nextHistory[0].get('transferId', '') == withdraw.id && nextHistory[0].get('type', '') == 'retrait_item' &&
        nextHistory[0].get('msg', '').size() <= 280 &&
        nextHistory == [nextHistory[0]].concat(history.size() > 29 ? history[0:29] : history) &&
        bastionItemWithdrawChestAllowed(chest, after.get('coffre', []), index, withdraw.amount) &&
        bastionItemWithdrawCreditAllowed(get(charPath).data, getAfter(charPath).data, chest[index], withdraw.amount);
    }
    function bastionItemWithdrawChestAllowed(chest, nextChest, index, amount) {
      let entry = chest[index];
      let qty = entry.get('quantite', 0);
      let prefix = index == 0 ? [] : chest[0:index];
      let suffix = index + 1 == chest.size() ? [] : chest[index + 1:chest.size()];
      return qty is int && amount <= qty && nextChest is list && (
        (qty == amount && nextChest == prefix.concat(suffix)) ||
        (qty > amount && nextChest.size() == chest.size() &&
          nextChest[index].get('quantite', 0) == qty - amount &&
          nextChest[index].diff(entry).affectedKeys().hasOnly(['quantite']) &&
          nextChest == prefix.concat([nextChest[index]]).concat(suffix))
      );
    }
    // Copies identiques de l'objet d'origine (bastionChestTemplate côté client),
    // ajoutées en fin d'inventaire sans toucher aux entrées existantes.
    function bastionItemWithdrawCreditAllowed(before, after, entry, amount) {
      let inventory = before.get('inventaire', []);
      let nextInventory = after.get('inventaire', []);
      let size = inventory.size();
      let base = entry.get('originalItem', { 'nom': entry.get('nom', ''), 'icone': entry.get('emoji', '📦') });
      return nextInventory is list &&
        after.diff(before).affectedKeys().hasOnly(['inventaire', 'inventoryHistory']) &&
        nextInventory.size() == size + amount &&
        (size == 0 || nextInventory[0:size] == inventory) &&
        nextInventory[size].get('qte', 0) == 1 &&
        nextInventory[size].diff(base).affectedKeys().hasOnly(['qte']) &&
        nextInventory[size:nextInventory.size()].removeAll([nextInventory[size]]).size() == 0;
    }

    function bastionInvestmentCreateAllowed(adventureId) {
      let data = request.resource.data;
      return data.get('uid', '') == request.auth.uid
        && data.get('charId', '') != ''
        && data.get('roomSlug', '') != ''
        && data.get('roomSlug', '').size() <= 120
        && data.get('amount', 0) is int
        && data.get('amount', 0) > 0
        && data.get('amount', 0) <= 10000000
        && canControlAdventureCharacter(adventureId, data.charId);
    }
    function bastionInvestmentUpdateAllowed(adventureId) {
      let data = request.resource.data;
      return resource.data.get('uid', '') == request.auth.uid
        && data.get('amount', 0) is int
        && data.get('amount', 0) >= resource.data.get('amount', 0)
        && data.get('amount', 0) <= 10000000
        && data.diff(resource.data).affectedKeys().hasOnly(['amount', 'charName', 'updatedAt'])
        && canControlAdventureCharacter(adventureId, data.charId);
    }
    // Une cotisation d'un Bastion secondaire doit ajouter la dépense correspondante
    // au livre de compte dans la même transaction, sans réécrire les anciennes lignes.
    function bastionInvestmentHasDebit(adventureId, charId, pledgeId, amount) {
      let charPath = /databases/$(database)/documents/adventures/$(adventureId)/characters/$(charId);
      let before = get(charPath).data;
      let after = getAfter(charPath).data;
      let beforeIncome = before.get('compte', {}).get('recettes', []);
      let beforeSpend = before.get('compte', {}).get('depenses', []);
      let afterIncome = after.get('compte', {}).get('recettes', []);
      let afterSpend = after.get('compte', {}).get('depenses', []);
      return amount > 0
        && after.diff(before).affectedKeys().hasOnly(['compte', 'bastionPledge'])
        && after.get('bastionPledge', '') == pledgeId
        && afterSpend.size() == beforeSpend.size() + 1
        && afterSpend[beforeSpend.size()].get('montant', 0) == amount
        && beforeSpend.concat([afterSpend[beforeSpend.size()]]) == afterSpend
        && (
          beforeIncome == afterIncome ||
          (beforeIncome.size() == 0 && beforeSpend.size() == 0 &&
           afterIncome.size() == 1 && afterIncome[0].get('montant', -1) == before.get('or', 0) &&
           amount <= before.get('or', 0))
        );
    }
    function canControlVttToken(adventureId, tokenId) {
      let tokenPath = /databases/$(database)/documents/adventures/$(adventureId)/vttTokens/$(tokenId);
      let token = get(tokenPath).data;
      return isAdvAdmin(adventureId) ||
        (inAdventure(adventureId) &&
          tokenId is string &&
          exists(tokenPath) &&
           (token.get('ownerId', null) == request.auth.uid ||
           token.get("controlDelegates", []).hasAny([request.auth.uid]) ||
            (token.get('characterId', null) is string &&
            canControlAdventureCharacter(adventureId, token.characterId))));
    }
    function canCreateAdventurePlayer(adventureId) {
      return isAdvAdmin(adventureId) ||
             (inAdventure(adventureId) &&
              request.resource.data.keys().hasAny(["charId"]) &&
              canControlAdventureCharacter(adventureId, request.resource.data.charId) &&
              (!request.resource.data.keys().hasAny(["imageUrl"]) ||
               request.resource.data.imageUrl == ""));
    }
    function canUpdateAdventurePlayer(adventureId) {
      return isAdvAdmin(adventureId) ||
             (inAdventure(adventureId) &&
              resource.data.keys().hasAny(["charId"]) &&
              canControlAdventureCharacter(adventureId, resource.data.charId) &&
              request.resource.data.charId == resource.data.charId &&
              !request.resource.data.diff(resource.data)
                .affectedKeys().hasAny(["imageUrl"]));
    }
    // Autorise une mise à jour très limitée des ressources d'un personnage depuis
    // un token que l'utilisateur possède ou contrôle par délégation. Le lien entre
    // le token et la fiche est vérifié côté serveur : connaître un tokenId ne suffit
    // donc jamais à modifier une autre fiche.
    function canUseCharacterResourceViaToken(adventureId, charId, tokenId) {
      let tokenPath = /databases/$(database)/documents/adventures/$(adventureId)/vttTokens/$(tokenId);
      let token = get(tokenPath).data;
      return isLoggedIn() &&
             tokenId is string &&
             exists(tokenPath) &&
             (
               token.ownerId == request.auth.uid ||
               (token.controlDelegates is list &&
                request.auth.uid in token.controlDelegates)
             ) &&
             (
               token.characterId == charId ||
               (
                 token.summonOwnerId is string &&
                 get(/databases/$(database)/documents/adventures/$(adventureId)/vttTokens/$(token.summonOwnerId)).data.characterId == charId
               )
             );
    }
    // ── Marché du Bastion ───────────────────────────────────────────────────
    // Une vente = une annonce `offre` de bastionAnnonces portant `listing` : l'objet
    // (copie d'affichage), le prix et, une fois vendue, l'acheteur. L'objet reste
    // dans l'inventaire du vendeur jusqu'à l'achat (v2 ; les ventes v1 l'avaient mis
    // en dépôt). Le statut EST l'état de la vente : active = en vente, resolved =
    // vendue, cancelled = retirée. À l'achat, l'objet et l'or passent par la clause
    // « Don entre membres » de characters, dans la MÊME transaction.
    function isMarketListing(data) {
      return data.get('type', '') == 'offre' && data.get('listing', null) is map;
    }
    function marketPriceValid(listing) {
      return listing.get('price', 0) is int &&
             listing.get('price', 0) >= 1 &&
             listing.get('price', 0) <= 1000000;
    }
    // Création : une vente démarre ouverte, avec 1 à 50 unités et sans acheteur.
    function marketCreateAllowed(data) {
      return data.get('listing', null) == null || (
        isMarketListing(data) &&
        data.get('status', 'active') == 'active' &&
        marketPriceValid(data.listing) &&
        data.listing.get('items', []) is list &&
        data.listing.get('items', []).size() >= 1 &&
        data.listing.get('items', []).size() <= 50 &&
        data.listing.get('buyerUid', '') == '' &&
        (data.listing.get('mode', 'fixed') != 'auction' || (
          data.listing.get('bid', null) == null &&
          data.listing.get('bidCount', 0) == 0
        ))
      );
    }
    // Enchère : le départ ne change plus après une offre ; l'achat immédiat,
    // facultatif, dépasse le départ et la meilleure offre.
    function marketAuctionPricesAllowed(before, after) {
      return (after.get('price', 0) == before.get('price', 0) || before.get('bid', null) == null) &&
             (!('buyNow' in after) || (
               after.buyNow is int &&
               after.buyNow > after.get('price', 0) &&
               after.buyNow <= 1000000 &&
               (before.get('bid', null) == null || after.buyNow > before.bid.get('amount', 0))
             ));
    }
    // Auteur : texte libre ; dans `listing`, seuls le prix (et, pour une enchère,
    // l'achat immédiat) changent, et seulement tant que la vente est ouverte. Le
    // statut ne va que de « en vente » à « retirée » (l'offre d'une enchère est
    // alors remboursée dans la même transaction) : rouvrir une vente close
    // dupliquerait l'objet déjà vendu (ou rendu en v1). Une annonce ordinaire ne
    // peut pas devenir une vente après coup.
    function marketAuthorUpdateAllowed(before, after) {
      return (!isMarketListing(before) && after.get('listing', null) == before.get('listing', null)) || (
        isMarketListing(before) &&
        isMarketListing(after) &&
        after.listing.diff(before.listing).affectedKeys().hasOnly(['price', 'buyNow']) &&
        marketPriceValid(after.listing) &&
        (after.listing.diff(before.listing).affectedKeys().size() == 0 || (
          before.get('status', 'active') == 'active' && (
            (before.listing.get('mode', 'fixed') == 'auction' && marketAuctionPricesAllowed(before.listing, after.listing)) ||
            (before.listing.get('mode', 'fixed') != 'auction' && !after.listing.diff(before.listing).affectedKeys().hasAny(['buyNow']))
          ))) &&
        (after.get('status', 'active') == before.get('status', 'active') ||
          (before.get('status', 'active') == 'active' && after.get('status', '') == 'cancelled'))
      );
    }
    // Acheteur (tout membre sauf l'auteur) : une vente ouverte passe « vendue » ;
    // dans `listing`, seuls les champs acheteur apparaissent, à son propre nom.
    function marketPurchaseAllowed(before, after) {
      return isMarketListing(before) &&
             before.get('status', 'active') == 'active' &&
             before.get('uid', '') != request.auth.uid &&
             after.diff(before).affectedKeys().hasOnly(['status', 'listing', 'updatedAt']) &&
             after.get('status', '') == 'resolved' &&
             isMarketListing(after) &&
             after.listing.diff(before.listing).affectedKeys()
               .hasOnly(['buyerUid', 'buyerCharId', 'buyerName', 'soldAt']) &&
             after.listing.get('buyerUid', '') == request.auth.uid &&
             (before.listing.get('mode', 'fixed') != 'auction' || (
               before.listing.get('buyNow', 0) is int &&
               before.listing.get('buyNow', 0) > 0
             ));
    }
    // Enchère (sans durée) : un membre (pas l'auteur) pose une offre à son nom,
    // plus haute que la précédente et au moins égale au départ. Seuls bid et
    // bidCount changent.
    function marketBidAllowed(adventureId, before, after) {
      return isMarketListing(before) &&
             before.listing.get('mode', 'fixed') == 'auction' &&
             before.get('status', 'active') == 'active' &&
             before.get('uid', '') != request.auth.uid &&
             after.diff(before).affectedKeys().hasOnly(['listing', 'updatedAt']) &&
             isMarketListing(after) &&
             after.listing.diff(before.listing).affectedKeys().hasOnly(['bid', 'bidCount']) &&
             after.listing.get('bid', null) is map &&
             after.listing.bid.get('uid', '') == request.auth.uid &&
             canControlAdventureCharacter(adventureId, after.listing.bid.get('charId', '')) &&
             after.listing.bid.get('amount', 0) is int &&
             after.listing.bid.amount >= before.listing.price &&
             after.listing.bid.amount <= 1000000 &&
             (before.listing.get('bid', null) == null || after.listing.bid.amount > before.listing.bid.amount) &&
             after.listing.get('bidCount', 0) == before.listing.get('bidCount', 0) + 1;
    }
    // Adjudication : l'auteur ou le propriétaire du personnage vendeur accepte
    // la meilleure offre ; l'annonce passe « vendue » au nom du gagnant. L'objet
    // et l'or passent par la clause « Don entre membres », dans la même transaction.
    function marketAdjudicateAllowed(adventureId, before, after) {
      return isMarketListing(before) &&
             before.listing.get('mode', 'fixed') == 'auction' &&
             before.get('status', 'active') == 'active' &&
             (before.get('uid', '') == request.auth.uid ||
               (before.listing.get('sellerCharId', before.get('charId', '')) == before.get('charId', '') &&
                ownsAdventureCharacter(adventureId, before.get('charId', '')))) &&
             before.listing.get('bid', null) is map &&
             after.diff(before).affectedKeys().hasOnly(['status', 'listing', 'updatedAt']) &&
             after.get('status', '') == 'resolved' &&
             isMarketListing(after) &&
             after.listing.diff(before.listing).affectedKeys()
               .hasOnly(['buyerUid', 'buyerCharId', 'buyerName', 'soldAt']) &&
             after.listing.get('buyerUid', '') == before.listing.bid.get('uid', '') &&
             after.listing.get('buyerCharId', '') == before.listing.bid.get('charId', '');
    }
    // ── Collections LEGACY top-level — ADMIN ONLY ───────────────────────────
    // Toutes les données « métier » sont désormais scopées par aventure
    // (adventures/{advId}/…, cf. _colPath dans data/firestore.js : seules `users`
    // et `adventures` restent globales). Ces collections racine ne sont plus ni
    // lues ni écrites par l'app en fonctionnement normal ; elles ne subsistent que
    // comme SOURCE de la migration (super-admin, runMigration).
    //
    // L'app étant publique et l'inscription email ouverte, la frontière de confiance
    // ne peut PAS être `isLoggedIn` ici : un inconnu qui s'inscrit deviendrait
    // « membre ». On verrouille donc tout le legacy racine en admin-only — un compte
    // étranger n'y a plus aucun accès (ni lecture/PII, ni vandalisme).
    match /shop/{id}              { allow read, write: if isAdmin(); }
    match /shopContent/{id}       { allow read, write: if isAdmin(); }
    match /shopCategories/{id}    { allow read, write: if isAdmin(); }
    match /story/{id}             { allow read, write: if isAdmin(); }
    match /story_meta/{id}        { allow read, write: if isAdmin(); }
    match /places/{id}            { allow read, write: if isAdmin(); }
    match /organizations/{id}     { allow read, write: if isAdmin(); }
    match /place_types/{id}       { allow read, write: if isAdmin(); }
    match /map_lieux/{id}         { allow read, write: if isAdmin(); }
    match /npcs/{id}              { allow read, write: if isAdmin(); }
    match /npc_affinites/{id}     { allow read, write: if isAdmin(); }
    // Capteur d'erreurs client : tout joueur connecté peut créer/incrémenter un
    // doc d'erreur (id = hash de la signature → collection bornée) ; seul le MJ lit.
    match /errors/{id}            { allow create, update: if isLoggedIn(); allow read, delete: if isAdmin(); }
    match /settings/{id}          { allow read, write: if isAdmin(); }
    match /achievements/{id}      { allow read, write: if isAdmin(); }
    match /achievements_meta/{id} { allow read, write: if isAdmin(); }
    match /bestiary/{id}          { allow read, write: if isAdmin(); }
    match /bestiaire/{id}         { allow read, write: if isAdmin(); }
    match /bestiary_meta/{id}     { allow read, write: if isAdmin(); }
    match /bestiary_tracker/{id}  { allow read, write: if isAdmin(); }
    match /collection/{id}        { allow read, write: if isAdmin(); }
    match /collectionSettings/{id}{ allow read, write: if isAdmin(); }
    match /players/{id}           { allow read, write: if isAdmin(); }
    match /world/{id}             { allow read, write: if isAdmin(); }
    match /informations/{id}      { allow read, write: if isAdmin(); }
    match /tutorial/{id}          { allow read, write: if isAdmin(); }
    match /recettes/{id}          { allow read, write: if isAdmin(); }
    match /recipes/{id}           { allow read, write: if isAdmin(); }
    match /combat_styles/{id}     { allow read, write: if isAdmin(); }
    match /order/{id}             { allow read, write: if isAdmin(); }
    match /bastion/{id}           { allow read, write: if isAdmin(); }
    match /story_histories/{id}   { allow read, write: if isAdmin(); }
    match /characters/{id}        { allow read, write: if isAdmin(); }
    match /users/{uid} {
      // PII (email, pseudo, isAdmin) : lisible seulement par soi-même et le
      // super-admin. Empêche la moisson d'emails (inconnu inscrit → lire les uids
      // ailleurs → get users/{uid}). `list` déjà réservé à l'admin.
      allow get:    if request.auth.uid == uid || isAdmin();
      allow list:   if isAdmin();
      allow create: if isUserSelfCreate(uid) || isAdmin();
      allow update: if isUserSelfUpdate(uid) || isAdmin();
      // Un utilisateur réauthentifié peut supprimer son propre document depuis
      // la page Compte. Firebase Auth impose séparément la connexion récente.
      allow delete: if (isLoggedIn() && request.auth.uid == uid) || isAdmin();
      // plan/premium/premiumUntil/subscription ne sont pas dans isUserSelfUpdate :
      // seul le super-admin ou un futur webhook serveur peut accorder/retirer Premium.
      // Les avantages consommés par les joueurs passent ensuite par l'aventure
      // (adventures/{id}.premiumAccess), pas par le plan individuel de chaque joueur.
    }
    // Réglages GLOBAUX de l'app (ex. catalogue d'avatars → app_config/profileIcons) :
    // lecture par tout utilisateur connecté ; écriture réservée au SUPER-ADMIN
    // (isAdmin() = users/{uid}.isAdmin == true). Les MJ d'aventure (adventures.admins,
    // sans users.isAdmin) ne peuvent PAS écrire. `isAdmin` n'est pas auto-attribuable
    // (isUserSelfUpdate le borne à email/pseudo/avatarIcon → seul un admin/la console le pose).
    match /app_config/{id} { allow read: if isLoggedIn(); allow write: if isAdmin(); }
    // Requête collectionGroup 'characters' (écran Compte : portraits d'avatar de
    // TOUTES les aventures du joueur). Un joueur ne peut lire par ce biais QUE ses
    // PROPRES personnages (uid == soi). Nécessite aussi un index collection-group
    // sur `uid` (Firestore fournit le lien de création au 1er appel).
    match /{path=**}/characters/{charId} {
      allow read: if isLoggedIn() && resource.data.uid == request.auth.uid;
    }
    match /adventures/{adventureId} {
      allow list:   if isAdmin() ||
                       (isLoggedIn() &&
                         (
                           resource.data.accessList.hasAny([request.auth.uid]) ||
                           resource.data.admins.hasAny([request.auth.uid]) ||
                           hasEmailAccess(resource.data) ||
                           hasEmailInvite(resource.data)
                         ));
      allow get:    if isAdmin() ||
                       (isLoggedIn() &&
                         (
                           resource.data.accessList.hasAny([request.auth.uid]) ||
                           resource.data.admins.hasAny([request.auth.uid]) ||
                           hasEmailAccess(resource.data) ||
                           hasEmailInvite(resource.data)
                         ));
      // Création ouverte à tout utilisateur connecté : il devient l'unique MJ de sa
      // nouvelle aventure. On force createdBy/admins/accessList = [uid] pour empêcher
      // d'injecter des membres tiers dès la création (invitedEmails reste libre =
      // inviter à la création, protégé par l'acceptation explicite côté invité).
      allow create: if isAdmin() ||
                       (isLoggedIn() &&
                        request.resource.data.createdBy == request.auth.uid &&
                        request.resource.data.admins == [request.auth.uid] &&
                        request.resource.data.accessList == [request.auth.uid] &&
                        adventureCreatePlanAllowed(request.resource.data) &&
                        adventureCreateFeaturesAllowed(request.resource.data));
      allow update: if (isAdvAdmin(adventureId) &&
                        adventureAdminUpdateAllowed(resource.data, request.resource.data)) ||
                       isAccountSelfRepair(resource.data, request.resource.data) ||
                       isSameEmailSelfRelink(resource.data, request.resource.data) ||
                       isInviteAccept(resource.data, request.resource.data) ||
                       isInviteDecline(resource.data, request.resource.data) ||
                       isInviteLinkJoin(resource.data, request.resource.data) ||
                       isMemberProfileSelfUpdate(resource.data, request.resource.data) ||
                       isSelfLeave(resource.data, request.resource.data);
      allow delete: if isAdvAdmin(adventureId);
      // Boutique : MJ écrit tout, les joueurs peuvent uniquement mettre à jour `dispo`
      // (décrément à l'achat, incrément à la revente).
      match /shop/{id} {
        allow read:   if premiumFeatureAllowed(adventureId);
        allow write:  if premiumFeatureWriteAllowed(adventureId);
        allow update: if inAdventure(adventureId)
          && isPremiumAdventure(adventureId)
          && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['dispo']);
      }
      // Index groupé du catalogue (data/shop-index.js) : publié par le client MJ,
      // lu par les joueurs à la place de toute la collection shop (~490 lectures).
      match /shopIndex/{id} {
        allow read:  if premiumFeatureAllowed(adventureId);
        allow write: if premiumFeatureWriteAllowed(adventureId);
      }
      // Contenus longs (livres, lettres…) séparés du catalogue : ils ne sont lus
      // qu'à l'ouverture depuis l'inventaire et n'alourdissent plus la boutique.
      match /shopContent/{id} {
        allow read:  if premiumFeatureAllowed(adventureId);
        allow write: if premiumFeatureWriteAllowed(adventureId);
      }
      match /shopCategories/{id}    { allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      match /story/{id}             { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      // Index groupés (data/collection-index.js) : MÊME lecture que la collection
      // source, écrits par le client MJ.
      match /storyIndex/{id}        { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /story_meta/{id}        { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /places/{id}            { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /organizations/{id}     { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /place_types/{id}       { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /map_lieux/{id}         { allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      match /npcs/{id} {
        allow read:  if inAdventure(adventureId);
        allow write: if isAdvAdmin(adventureId);
        // VTT : tout membre de l'aventure peut appliquer dégâts + buffs/états sur
        // une fiche PNJ (cohérent avec les permissions vttTokens et characters).
        allow update: if inAdventure(adventureId)
          && request.resource.data.diff(resource.data)
               .affectedKeys().hasOnly(['hp', 'pvCombatHp', 'buffs', 'conditions']);
      }
      // Relations PNJ ↔ joueur : tout membre (ressenti du joueur). Les 3 docs de
      // réglages (types, seuils, icônes d'organisation) ne sont écrits que par le MJ
      // (npcs.js) : réservés au MJ pour qu'un membre ne puisse pas les écraser.
      match /npc_affinites/{id}     { allow read: if inAdventure(adventureId); allow write: if (!(id in ['npc_affinite_types', 'npc_affinite_seuils', 'npc_org_icons']) && inAdventure(adventureId)) || isAdvAdmin(adventureId); }
      match /settings/{id}          { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /achievements/{id} {
        allow read: if premiumFeatureAllowed(adventureId);
        allow write: if premiumFeatureWriteAllowed(adventureId);

        match /discussion/{entryId} {
          function canReadAchievementDiscussion() {
            let parent = /databases/$(database)/documents/adventures/$(adventureId)/achievements/$(id);
            return premiumFeatureAllowed(adventureId) &&
              ((exists(parent) && get(parent).data.get('secret', false) != true) ||
               isAdvAdmin(adventureId));
          }
          function validReaction(data) {
            return data.kind == 'reaction' &&
              data.keys().hasOnly(['kind', 'authorId', 'emoji']) &&
              data.authorId is string && data.authorId.size() > 0 &&
              entryId == 'reaction-' + data.authorId &&
              data.emoji is string &&
              (data.emoji in ['👍', '❤️', '😂', '🔥', '🎉'] ||
               data.emoji.matches(':[a-z0-9_]{1,32}:'));
          }
          function validComment(data) {
            return data.kind == 'comment' &&
              data.keys().hasOnly(['kind', 'authorId', 'text', 'createdAt']) &&
              data.authorId is string && data.authorId.size() > 0 &&
              !entryId.matches('reaction-.*') &&
              data.text is string && data.text.size() > 0 && data.text.size() <= 1000 &&
              data.createdAt is timestamp;
          }
          allow read: if canReadAchievementDiscussion();
          allow create: if canReadAchievementDiscussion() &&
            (validReaction(request.resource.data) || validComment(request.resource.data)) &&
            ((request.resource.data.authorId == request.auth.uid &&
              (request.resource.data.kind == 'reaction' || request.resource.data.createdAt == request.time)) ||
             isAdvAdmin(adventureId));
          // Un auteur met à jour sa propre réaction ; le MJ peut restaurer un backup.
          allow update: if canReadAchievementDiscussion() &&
            ((validReaction(request.resource.data) && request.resource.data.authorId == request.auth.uid) ||
             (isAdvAdmin(adventureId) && (validReaction(request.resource.data) || validComment(request.resource.data))));
          allow delete: if canReadAchievementDiscussion() &&
            (resource.data.authorId == request.auth.uid || isAdvAdmin(adventureId));
        }
      }
      match /achievementsIndex/{id} { allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      match /achievements_meta/{id} { allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      // Hauts-faits SECRETS (prophéties / twists) : sous-collection MJ-only.
      // Sortis de `achievements` pour ne PAS être téléchargés par les joueurs
      // (Firestore ne masque pas un doc à la lecture → vrai secret serveur, plus
      // seulement filtré dans l'UI). Révéler = déplacer le doc vers `achievements`.
      match /achievements_secret/{id} { allow read, write: if premiumFeatureWriteAllowed(adventureId); }
      match /bestiary/{id}          { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /bestiaryIndex/{id}     { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /bestiary_meta/{id}     { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      // Carnet de bestiaire : 1 doc par joueur (id = uid). Le joueur n'écrit que le
      // sien ; le MJ écrit tous les carnets (vue « en tant que »). Le cas joueur est
      // testé en premier : isAdvAdmin lit users/{uid} (1 lecture facturée de plus,
      // pour un joueur, à chaque sauvegarde de son carnet sinon).
      match /bestiary_tracker/{id}  { allow read: if inAdventure(adventureId); allow write: if (id == request.auth.uid && inAdventure(adventureId)) || isAdvAdmin(adventureId); }
      match /collection/{id}        { allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      match /collectionIndex/{id}   { allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      match /collectionSettings/{id}{ allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      // Contenu SECRET des cartes (recto / nom / défi des cartes non révélées) :
      // sous-collection MJ-only. Le doc public `collection/{id}` ne contient que la
      // projection révélée (cf. _publicProjection dans collection.js) → les joueurs
      // ne téléchargent plus le contenu des cartes verrouillées ou masquées.
      match /collection_secret/{id} { allow read, write: if premiumFeatureWriteAllowed(adventureId); }
      // Présentations joueurs : lecture membres, écriture MJ ou propriétaire du personnage lié.
      match /players/{id} {
        allow read:   if premiumFeatureAllowed(adventureId);
        allow create: if premiumFeatureWriteAllowed(adventureId) && canCreateAdventurePlayer(adventureId);
        allow update: if premiumFeatureWriteAllowed(adventureId) && canUpdateAdventurePlayer(adventureId);
        allow delete: if premiumFeatureWriteAllowed(adventureId) && canUpdateAdventurePlayer(adventureId);
      }
      // world/ mélange deux choses. Le Guide (main) et la Carte (map, map_fog) sont des
      // pages Premium. Tout le reste = réglages de base de TOUTE aventure (système de
      // sorts, états, types de dégâts, règles de personnage, émotes…) : les réserver au
      // Premium privait les aventures gratuites de leurs réglages (« Accès refusé » au VTT).
      match /world/{id} {
        allow get:   if (!(id in ['main', 'map', 'map_fog']) && inAdventure(adventureId)) ||
                        premiumFeatureAllowed(adventureId);
        // Lister (export, suppression de l'aventure) : MJ seulement, `id` y est inconnu.
        allow list:  if isAdvAdmin(adventureId);
        allow write: if (!(id in ['main', 'map', 'map_fog']) && isAdvAdmin(adventureId)) ||
                        premiumFeatureWriteAllowed(adventureId);
      }
      // Contenu « diapo » des sections du Guide, déporté hors de world/main (1 doc/section,
      // budget 1 Mo propre). Mêmes droits que world : lecture membre, écriture MJ.
      match /worldPages/{id}        { allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      // Page « Diapo » : diaporama interactif du MJ (doc diapo/main). Lecture membre, écriture MJ.
      match /diapo/{id}             { allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      match /informations/{id}      { allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      match /tutorial/{id}          { allow read: if premiumFeatureAllowed(adventureId); allow write: if premiumFeatureWriteAllowed(adventureId); }
      match /recettes/{id}          { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /recipes/{id}           { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /combat_styles/{id}     { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /order/{id}             { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      // Répertoire léger : affectations consultables par les membres mais modifiables uniquement par le MJ.
      match /bastionDirectory/main {
        allow read: if inAdventure(adventureId) || isAdvAdmin(adventureId);
        allow write: if isAdvAdmin(adventureId);
      }
      match /bastion/{id} {
        allow get: if canUseBastion(adventureId, id);
        allow list: if isAdvAdmin(adventureId);
        allow create, delete: if isAdvAdmin(adventureId);
        allow update: if isAdvAdmin(adventureId) ||
          (canUseBastion(adventureId, id) && bastionItemDepositAllowed(adventureId, resource.data, request.resource.data)) ||
          (canUseBastion(adventureId, id) && bastionItemWithdrawAllowed(adventureId, resource.data, request.resource.data)) ||
          (canUseBastion(adventureId, id) && bastionGoldTransferAllowed(adventureId, id, resource.data, request.resource.data));
      }
      // Cagnotte ciblée des salles : un document cumulé par joueur/personnage/salle.
      // Les joueurs ne peuvent qu'augmenter leur propre contribution ; sa dépense
      // effective reste pilotée par le document bastion/main réservé au MJ.
      match /bastionInvestments/{id} {
        allow read: if canUseBastion(adventureId, 'main');
        allow create: if isAdvAdmin(adventureId) ||
          (canUseBastion(adventureId, 'main') && bastionInvestmentCreateAllowed(adventureId));
        allow update: if isAdvAdmin(adventureId) ||
          (canUseBastion(adventureId, 'main') && bastionInvestmentUpdateAllowed(adventureId));
        allow delete: if isAdvAdmin(adventureId);
      }
      match /bastionScopedInvestments/{id} {
        allow list: if canUseBastion(adventureId, resource.data.bastionId);
        // Le premier versement lit aussi la contribution qui n'existe pas encore.
        allow get: if isAdvAdmin(adventureId) || (inAdventure(adventureId) && (
          !exists(/databases/$(database)/documents/adventures/$(adventureId)/bastionScopedInvestments/$(id)) ||
          canUseBastion(adventureId, resource.data.bastionId)
        ));
        allow create: if isAdvAdmin(adventureId) ||
          (request.resource.data.bastionId != 'main' &&
           canUseBastion(adventureId, request.resource.data.bastionId) && bastionInvestmentCreateAllowed(adventureId) &&
           bastionInvestmentHasDebit(adventureId, request.resource.data.charId, id, request.resource.data.amount));
        allow update: if isAdvAdmin(adventureId) ||
          (canUseBastion(adventureId, resource.data.bastionId) && bastionInvestmentUpdateAllowed(adventureId) &&
           bastionInvestmentHasDebit(adventureId, resource.data.charId, id, request.resource.data.amount - resource.data.amount));
        allow delete: if isAdvAdmin(adventureId);
      }
      // Mur social du Bastion : 1 document par publication. `main.items` est conservé
      // uniquement pour les annonces historiques. Un membre peut interagir, mais pas
      // réécrire le texte ou les images d'un autre auteur ; suppression = auteur/MJ.
      match /bastionAnnonces/{id} {
        allow read: if inAdventure(adventureId);
        allow create: if inAdventure(adventureId) && (
          (id == 'main' && isAdvAdmin(adventureId)) || (
            request.resource.data.get('uid', '') == request.auth.uid &&
            (
              isAdvAdmin(adventureId) || (
                request.resource.data.get('charId', '') != '' &&
                exists(/databases/$(database)/documents/adventures/$(adventureId)/characters/$(request.resource.data.charId)) &&
                canControlAdventureCharacter(adventureId, request.resource.data.charId)
              )
            ) &&
            request.resource.data.get('text', '').size() <= 4000 &&
            request.resource.data.get('type', 'message') in ['message', 'quete', 'offre', 'demande'] &&
            request.resource.data.get('status', 'active') in ['active', 'resolved', 'cancelled'] &&
            request.resource.data.get('images', []).size() <= 3 &&
            request.resource.data.get('imageCount', 0) <= 3 &&
            request.resource.data.get('imagePreview', '').size() <= 80000 &&
            request.resource.data.get('pinned', false) == false &&
            marketCreateAllowed(request.resource.data)
          )
        );
        // Marché : prix (auteur) et achat (tout membre) passent ici. Requête des
        // ventes ouvertes = deux égalités (type + status), sans index composite.
        allow update: if inAdventure(adventureId) && (
          (id == 'main' && isAdvAdmin(adventureId)) ||
          isAdvAdmin(adventureId) ||
          (resource.data.get('uid', '') == request.auth.uid &&
            request.resource.data.diff(resource.data).affectedKeys().hasOnly([
              'text', 'type', 'status', 'editedAt', 'updatedAt', 'reactions', 'commentCount', 'listing'
            ]) && request.resource.data.get('text', '').size() <= 4000
               && request.resource.data.get('type', 'message') in ['message', 'quete', 'offre', 'demande']
               && request.resource.data.get('status', 'active') in ['active', 'resolved', 'cancelled']
               && marketAuthorUpdateAllowed(resource.data, request.resource.data)) ||
          request.resource.data.diff(resource.data).affectedKeys()
            .hasOnly(['reactions', 'commentCount', 'updatedAt']) ||
          marketPurchaseAllowed(resource.data, request.resource.data) ||
          marketBidAllowed(adventureId, resource.data, request.resource.data) ||
          marketAdjudicateAllowed(adventureId, resource.data, request.resource.data)
        );
        allow delete: if inAdventure(adventureId) && (
          isAdvAdmin(adventureId) || resource.data.get('uid', '') == request.auth.uid
        );
      }
      // Médias séparés : un post reste léger même avec plusieurs images. Les anciens
      // posts qui portent encore `images` directement restent lisibles.
      match /bastionWallMedia/{id} {
        allow read: if inAdventure(adventureId);
        allow create: if inAdventure(adventureId)
          && request.resource.data.get('uid', '') == request.auth.uid
          && request.resource.data.get('images', []).size() <= 3;
        allow update, delete: if inAdventure(adventureId)
          && (isAdvAdmin(adventureId) || resource.data.get('uid', '') == request.auth.uid);
      }
      // Signal de non-lus : un seul doc `bastionWall/meta` porte `lastActivityAt`,
      // bumpé à chaque publication / réponse. Sert la pastille de navigation
      // (shared/bastion-signal.js) sans abonner tout le mur hors de la page Bastion.
      match /bastionWall/{id} {
        allow read: if inAdventure(adventureId);
        allow create: if inAdventure(adventureId)
          && request.resource.data.keys().hasOnly(['lastActivityAt']);
        allow update: if inAdventure(adventureId)
          && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['lastActivityAt']);
      }
      // Une réponse = un document : un fil actif ne peut plus faire dépasser au post
      // principal la limite Firestore de 1 Mio.
      match /bastionWallComments/{id} {
        allow read: if inAdventure(adventureId);
        allow create: if inAdventure(adventureId)
          && request.resource.data.get('uid', '') == request.auth.uid
          && request.resource.data.get('postId', '') != ''
          && exists(/databases/$(database)/documents/adventures/$(adventureId)/bastionAnnonces/$(request.resource.data.postId))
          && request.resource.data.get('text', '').size() <= 1200
          && request.resource.data.get('charId', '') != ''
          && (
            isAdvAdmin(adventureId) || (
              exists(/databases/$(database)/documents/adventures/$(adventureId)/characters/$(request.resource.data.charId)) &&
              canControlAdventureCharacter(adventureId, request.resource.data.charId)
            )
          );
        allow update: if inAdventure(adventureId)
          && (isAdvAdmin(adventureId) || resource.data.get('uid', '') == request.auth.uid)
          && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['text', 'editedAt'])
          && request.resource.data.get('text', '').size() <= 1200;
        allow delete: if inAdventure(adventureId)
          && (isAdvAdmin(adventureId) || resource.data.get('uid', '') == request.auth.uid ||
            get(/databases/$(database)/documents/adventures/$(adventureId)/bastionAnnonces/$(resource.data.postId)).data.uid == request.auth.uid);
      }
      // Lecture synchronisée entre les appareils : chacun ne peut écrire que son doc.
      match /bastionWallReads/{uid} {
        allow read: if inAdventure(adventureId) && uid == request.auth.uid;
        allow write: if inAdventure(adventureId) && uid == request.auth.uid
          && request.resource.data.get('uid', '') == request.auth.uid;
      }
      // Événements ciblés utilisés par la cloche. Ils ne contiennent qu'un extrait
      // d'un post déjà visible par tous les membres de l'aventure.
      // INDEX COMPOSITE CONSEILLÉ (quota : chacun ne lit que SES événements) :
      //   Collection `bastionWallNotifications` (scope Collection) — targetUid ASC, ts DESC.
      //   Sans lui, l'app retombe sur les 100 derniers événements de tous (lien
      //   « create index » loggué en console au 1er chargement).
      match /bastionWallNotifications/{id} {
        allow read: if inAdventure(adventureId);
        allow create: if inAdventure(adventureId)
          && request.resource.data.get('actorUid', '') == request.auth.uid
          && request.resource.data.get('targetUid', '') != ''
          && request.resource.data.get('text', '').size() <= 180;
        allow delete: if inAdventure(adventureId)
          && (isAdvAdmin(adventureId) || resource.data.get('targetUid', '') == request.auth.uid ||
            resource.data.get('actorUid', '') == request.auth.uid ||
            get(/databases/$(database)/documents/adventures/$(adventureId)/bastionAnnonces/$(resource.data.postId)).data.uid == request.auth.uid);
      }
      match /story_histories/{id}   { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      match /agenda_session/{id}    { allow read: if inAdventure(adventureId); allow write: if isAdvAdmin(adventureId); }
      // Point de reprise : un seul document par groupe, jamais de brouillon.
      // Les destinataires sont fixés par le MJ au moment du partage. La liste
      // des participants d'une quête, elle, est modifiable par les joueurs.
      match /sessionBriefs/{groupId} {
        allow get: if isAdvAdmin(adventureId) ||
          (inAdventure(adventureId) && request.auth.uid in resource.data.readers);
        allow create, update: if isAdvAdmin(adventureId) &&
          request.resource.data.keys().hasOnly(['summary', 'objective', 'readers', 'at']) &&
          request.resource.data.summary is string && request.resource.data.summary.size() <= 4000 &&
          request.resource.data.objective is string && request.resource.data.objective.size() <= 240 &&
          request.resource.data.readers is list && request.resource.data.at is int;
        allow delete: if isAdvAdmin(adventureId);
      }
      match /availabilities/{uid} {
        allow read: if inAdventure(adventureId);
        allow write: if inAdventure(adventureId) && uid == request.auth.uid;
      }
      match /characters/{id} {
        allow read: if inAdventure(adventureId);
        allow create: if inAdventure(adventureId) &&
          (request.resource.data.uid == request.auth.uid || isAdvAdmin(adventureId));
        allow update: if inAdventure(adventureId) && (
          resource.data.uid == request.auth.uid ||
          isAdvAdmin(adventureId) ||
          // Le délégué édite toute la fiche, sans pouvoir changer son propriétaire
          // ni s'accorder/révoquer lui-même la délégation.
          (
            resource.data.get('controlDelegates', []).hasAny([request.auth.uid]) &&
            !request.resource.data.diff(resource.data).affectedKeys()
              .hasAny(['uid', 'controlDelegates'])
          ) ||
          isCharacterUidSelfRepair(resource.data, request.resource.data) ||
          isCharacterUidSameEmailRelink(adventureId, resource.data, request.resource.data) ||
          // Don entre membres : le destinataire recoit l'objet et sa trace dans
          // l'historique au sein du meme batch atomique. Le Marché du Bastion s'en
          // sert aussi : l'acheteur crédite le vendeur (`compte`) dans sa transaction.
          request.resource.data.diff(resource.data).affectedKeys()
            .hasOnly(['inventaire', 'inventoryHistory', 'compte']) ||
          // PM dépensés, rendus ou saisis depuis le VTT par le propriétaire ou un
          // délégué du token. Les deux champs sont canoniquement synchronisés.
          // `vttControlTokenId` fournit à la règle le token précis à vérifier.
          (
            request.resource.data.diff(resource.data).affectedKeys()
              .hasOnly(['pm', 'pmActuel', 'vttControlTokenId']) &&
            canUseCharacterResourceViaToken(
              adventureId,
              id,
              request.resource.data.vttControlTokenId
            )
          ) ||
          // Certains sorts utilisent les PV du lanceur comme ressource. Un délégué
          // peut les dépenser, sans obtenir de droit sur les autres champs du perso.
          (
            request.resource.data.diff(resource.data).affectedKeys()
              .hasOnly(['hp', 'vttControlTokenId']) &&
            canUseCharacterResourceViaToken(
              adventureId,
              id,
              request.resource.data.vttControlTokenId
            )
          ) ||
          // ── VTT : tout membre de l'aventure peut écrire les champs de combat ──
          //   nécessaire pour que les sorts (DoT, soins, buffs, états) lancés par
          //   un joueur appliquent leur effet sur une fiche cible (PJ allié comme
          //   PJ ennemi). `garde` : ressource défensive gagnée quand la cible pare
          //   un coup — l'attaquant (ou le MJ) qui résout l'attaque crédite la Garde
          //   de la fiche parée, comme il applique dégâts/états.
          request.resource.data.diff(resource.data)
            .affectedKeys().hasOnly(['hp', 'pvCombatHp', 'buffs', 'conditions', 'garde'])
        );
        allow delete: if inAdventure(adventureId) &&
          canControlAdventureCharacter(adventureId, id);
      }
      // Bio « diapo » déportée hors du doc perso (budget 1 Mo propre). Doc id = charId.
      // Lecture : membre de l'aventure. Écriture : le MJ toujours ; le propriétaire du
      // perso lié SEULEMENT si le MJ ne l'a pas verrouillé (characters/{charId}.bioLocked
      // != true) → vrai verrou serveur, pas seulement l'UI.
      match /characterPages/{charId} {
        allow read:  if inAdventure(adventureId);
        allow write: if inAdventure(adventureId) && (
          isAdvAdmin(adventureId) ||
          (canControlAdventureCharacter(adventureId, charId) &&
           get(/databases/$(database)/documents/adventures/$(adventureId)/characters/$(charId)).data.get('bioLocked', false) != true)
        );
      }
      // Image source avant cadrage : document séparé par personnage + build afin
      // que le document `characters` reste toujours sous la limite de 1 Mio.
      match /characterMedia/{mediaId} {
        allow read: if inAdventure(adventureId);
        allow create: if inAdventure(adventureId) &&
          request.resource.data.get('charId', '') != '' &&
          canControlAdventureCharacter(adventureId, request.resource.data.charId);
        allow update: if inAdventure(adventureId) &&
          request.resource.data.get('charId', '') == resource.data.get('charId', '') &&
          canControlAdventureCharacter(adventureId, resource.data.charId);
        allow delete: if inAdventure(adventureId) &&
          canControlAdventureCharacter(adventureId, resource.data.charId);
      }
      // Galerie de portraits d'un personnage (document séparé, id = charId) : plusieurs
      // portraits réutilisables comme portrait affiché ET comme avatar de compte.
      // Stockée hors de `characters` pour rester sous la limite de 1 Mio. Mêmes droits
      // que characterMedia : contrôle du perso lié requis pour écrire.
      match /characterPortraits/{charId} {
        allow read: if inAdventure(adventureId);
        allow create: if inAdventure(adventureId) &&
          request.resource.data.get('charId', '') != '' &&
          canControlAdventureCharacter(adventureId, request.resource.data.charId);
        allow update: if inAdventure(adventureId) &&
          request.resource.data.get('charId', '') == resource.data.get('charId', '') &&
          canControlAdventureCharacter(adventureId, resource.data.charId);
        allow delete: if inAdventure(adventureId) &&
          canControlAdventureCharacter(adventureId, resource.data.charId);
      }
      // Quêtes : lecture tous, création/suppression MJ, mise à jour participants par les joueurs
      match /quests/{id} {
        allow read:           if inAdventure(adventureId);
        allow create, delete: if isAdvAdmin(adventureId);
        allow update:         if isAdvAdmin(adventureId) ||
          (inAdventure(adventureId) &&
           request.resource.data.diff(resource.data)
             .affectedKeys().hasOnly(['participants']));
      }
      // ── VTT ──────────────────────────────────────────────────────
      // Session (page active, état combat) : lecture tous, écriture MJ
      // Exception : les joueurs peuvent voter pour un court repos → ils ne
      // modifient QUE le sous-champ `shortRest.vote`, sans toucher `max`/`count`
      // qui restent réservés au MJ.
      match /vtt/{docId} {
        allow read:  if inAdventure(adventureId);
        allow write: if isAdvAdmin(adventureId);
        allow update: if inAdventure(adventureId)
          && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['shortRest'])
          && request.resource.data.shortRest.diff(resource.data.shortRest).affectedKeys().hasOnly(['vote']);
      }
      // Butin partagé : tous les membres lisent et écrivent
      match /vtt/loot {
        allow read, write: if inAdventure(adventureId);
      }
      // Statistiques d'aventure (compteurs incrémentaux) : tous les membres
      // lisent et incrémentent (un joueur compte ses propres jets/attaques).
      match /stats/{id} {
        allow read, write: if premiumFeatureAllowed(adventureId);
      }
      // Résumé historique compact des journaux VTT. Il remplace la relecture de
      // milliers d'entrées à chaque ouverture de la page Statistiques.
      match /statsRollups/{id} {
        allow read, write: if premiumFeatureAllowed(adventureId);
      }
      // Pages (cartes) : lecture tous, écriture MJ
      // Exception : les joueurs peuvent mettre à jour le champ `walls` (ouvrir/fermer portes et fenêtres)
      match /vttPages/{id} {
        allow read:  if inAdventure(adventureId);
        allow create: if isAdvAdmin(adventureId) &&
          (
            !request.resource.data.keys().hasAny(vttAdvancedFields()) ||
            isPremiumAdventure(adventureId)
          );
        allow update: if (
          isAdvAdmin(adventureId) &&
          (
            !request.resource.data.diff(resource.data).affectedKeys().hasAny(vttAdvancedFields()) ||
            isPremiumAdventure(adventureId)
          )
        ) || (
          inAdventure(adventureId)
          && isPremiumAdventure(adventureId)
          && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['walls'])
        );
        allow delete: if isAdvAdmin(adventureId);
      }
      // Repères tactiques privés : jamais dans vttPages, que les joueurs lisent.
      // Un seul document par scène. Le MJ peut nettoyer les plans d’une ancienne aventure.
      match /vttGmPlans/{pageId} {
        allow read, delete: if isAdvAdmin(adventureId);
        allow create, update: if isAdvAdmin(adventureId) && isPremiumAdventure(adventureId)
          && request.resource.data.keys().hasOnly(['markers'])
          && request.resource.data.markers is map
          && request.resource.data.markers.size() <= 500;
      }
      // Annotations (dessins) : tous créent, chacun modifie/supprime les siennes, MJ gère tout
      match /vttAnnotations/{id} {
        allow read:   if inAdventure(adventureId);
        allow create: if inAdventure(adventureId);
        allow update: if isAdvAdmin(adventureId) ||
                         (inAdventure(adventureId) && resource.data.createdBy == request.auth.uid);
        allow delete: if isAdvAdmin(adventureId) ||
                         (inAdventure(adventureId) && resource.data.createdBy == request.auth.uid);
      }
      // Tokens : MJ écrit tout.
      // Un joueur peut déplacer son propre token (col/row/movedThisTurn),
      // l'invoquer / le retirer sur la carte active (pageId/visible),
      // et infliger des dégâts aux ennemis (hp + pvCombatHp pour le suivi de groupe).
      // Il peut aussi appliquer des effets persistants (buffs/conditions) :
      // nécessaire pour que les sorts joueurs (DoT, états, enchantements) soient
      // équivalents aux sorts du MJ. Le coût d'autorisation est minime car ces
      // champs sont déjà manipulables côté MJ et toute action est traçable via vttLog.
      //
      // Délégation de contrôle : un joueur peut autoriser d'autres joueurs à
      // contrôler son token via le champ `controlDelegates` (array d'UIDs).
      // Le propriétaire (ownerId) ou un délégué peuvent alors faire les mêmes
      // updates que le propriétaire direct (déplacement, mvt en combat…).
      // Seul le propriétaire (ou le MJ) peut modifier la liste `controlDelegates`.
      match /vttTokens/{id} {
        allow read: if inAdventure(adventureId);
        allow write: if isAdvAdmin(adventureId);
        // Invocations JOUEUR : un joueur peut CRÉER un token de summon qui LUI
        // appartient (ownerId == lui), rattaché à un token source qu'il contrôle
        // (son perso). Sans ça, seuls les sorts d'invocation du MJ fonctionnent
        // (la création de token est refusée côté joueur → l'invocation échoue).
        // Bornage : c'est forcément un summon (pas de characterId/npcId/beastId),
        // et le token source doit être possédé ou délégué. Le nouveau token conserve
        // le propriétaire du lanceur : un délégué ne peut pas détourner l'invocation.
        allow create: if inAdventure(adventureId)
          && request.resource.data.characterId == null
          && request.resource.data.npcId == null
          && request.resource.data.beastId == null
          && request.resource.data.summonOwnerId is string
          && canControlVttToken(adventureId, request.resource.data.summonOwnerId)
          && request.resource.data.ownerId ==
            get(/databases/$(database)/documents/adventures/$(adventureId)/vttTokens/$(request.resource.data.summonOwnerId)).data.ownerId;
        // Contrôle du token : propriétaire OU délégué de contrôle.
        // `pageId`/`visible` permettent au joueur d'« Invoquer mon token » (le poser
        // sur la carte active). Les compteurs d'action et PM sont écrits lors d'une
        // attaque ou compétence ; sans eux, seul le déplacement délégué fonctionne.
        // « Fin de tour » : turnDoneEpoch indique une fin volontaire pour ce
        // round ou null pour reprendre. Ce signal ne change pas le tour actif.
        // `turnEpoch` date ces drapeaux de tour (vtt-turn-flags.js) : le passage de
        // round n'a plus à les réécrire. `technique*` : recharges et usages limités
        // des techniques d'arme, écrits sur le token du lanceur à l'attaque.
        allow update: if inAdventure(adventureId)
          // Les anciens pions n'ont pas toujours les champs de délégation.
          // Leur absence ne doit pas court-circuiter les droits de la fiche liée.
          && (request.auth.uid == resource.data.get('ownerId', null)
              || (resource.data.get('controlDelegates', []) is list
                  && request.auth.uid in resource.data.get('controlDelegates', []))
              || (resource.data.get('characterId', null) is string
                  && canControlAdventureCharacter(adventureId, resource.data.characterId)))
          && request.resource.data.diff(resource.data)
               .affectedKeys().hasOnly([
                 'col', 'row', 'movedThisTurn', 'movedCells', 'bonusMvt', 'moveOrigin',
                 'pageId', 'visible',
                 'attackedThisTurn', 'bonusActionThisTurn', 'reactionThisTurn', 'turnEpoch', 'turnDoneEpoch',
                 'pm', 'pmCombat', 'spellCooldowns',
                 'techniqueCooldowns', 'techniqueCombatKey', 'techniqueCombatUses',
                 'techniqueSessionKey', 'techniqueSessionUses'
               ])
          && (!request.resource.data.diff(resource.data).affectedKeys().hasAny(['turnDoneEpoch'])
              || request.resource.data.turnDoneEpoch == null
              || request.resource.data.turnDoneEpoch is int);
        // Sorts de déplacement : un joueur peut pousser/attirer une cible (ou échanger sa place avec elle)
        // sans pouvoir modifier sa page, sa visibilité ou ses compteurs de tour.
        allow update: if inAdventure(adventureId)
          && request.resource.data.diff(resource.data)
               .affectedKeys().hasOnly(['col', 'row']);
        // Dégâts / effets : tout membre de l'aventure
        allow update: if inAdventure(adventureId)
          && request.resource.data.diff(resource.data)
               .affectedKeys().hasOnly(['hp', 'pvCombatHp', 'buffs', 'conditions']);
        // Gestion des délégations : SEUL le propriétaire (et le MJ via la règle write ci-dessus)
        allow update: if inAdventure(adventureId)
          && request.auth.uid == resource.data.ownerId
          && request.resource.data.diff(resource.data)
               .affectedKeys().hasOnly(['controlDelegates']);
      }
      // Chat & log de dés PUBLIC : tous les membres de l'aventure lisent et écrivent.
      // Les jets cachés du MJ ne sont PAS ici (voir vttLogGm ci-dessous) → cette
      // collection ne contient aucun secret.
      // Suppression réservée au MJ : aucun chemin joueur ne supprime d'entrée, et un
      // membre ne doit pas pouvoir effacer l'historique (statistiques, jets).
      match /vttLog/{id} {
        allow read, create, update: if inAdventure(adventureId);
        allow delete: if isAdvAdmin(adventureId);
      }
      // Jets cachés du MJ : sous-collection réservée au MJ de l'aventure.
      // Les joueurs n'ont AUCUN accès (lecture ni écriture) → vrais jets secrets,
      // protégés côté serveur et plus seulement filtrés dans l'UI.
      match /vttLogGm/{id} {
        allow read, write: if isAdvAdmin(adventureId);
      }
      // Pings temps réel : tous les membres lisent ; chacun n'écrit que SON doc (id = uid,
      // seul chemin utilisé par le client : vtt.js _emitPing).
      match /vttPings/{id} {
        allow read: if inAdventure(adventureId);
        allow write: if id == request.auth.uid && inAdventure(adventureId);
      }
      // Visée & sceaux runiques temps réel : 1 doc par joueur (id = uid).
      // Porte les lignes de visée (active/srcId/targets/pageId) ET le champ
      // sigilFire {tokenId, sigil, targets, zone, impColor, pageId, n} qui déclenche
      // le sceau, la zone AoE et les impacts chez les autres joueurs, et
      // techniqueFire {areas, pageId, n} pour les zones transitoires des techniques.
      // Lecture : tous les membres · Écriture : chacun son propre doc.
      match /vttCasting/{uid} {
        allow read:  if inAdventure(adventureId);
        allow write: if inAdventure(adventureId) && uid == request.auth.uid;
      }
      // Présence app-wide : heartbeat depuis le client (1 doc par joueur, id = uid).
      // Lecture : tous les membres (pour permettre au MJ d'afficher qui est connecté).
      // Écriture : chacun entretient sa propre entrée ; le MJ peut retirer une
      // présence fantôme depuis la table sans pouvoir usurper son heartbeat.
      match /presence/{uid} {
        allow read:  if inAdventure(adventureId);
        allow create, update: if inAdventure(adventureId) && uid == request.auth.uid;
        allow delete: if (inAdventure(adventureId) && uid == request.auth.uid)
          || isAdvAdmin(adventureId);
      }
      // Activité (onglet Statistiques › Activité, MJ) : 1 doc par joueur (id = uid),
      // compteurs par jour envoyés par incréments (shared/activity-tracker.js).
      // Lecture : MJ uniquement · Écriture : chacun son propre doc, champs bornés.
      match /activity/{uid} {
        allow read:   if isAdvAdmin(adventureId);
        allow create, update: if inAdventure(adventureId) && uid == request.auth.uid
          && request.resource.data.keys().hasOnly(['uid', 'pseudo', 'lastSeen', 'days'])
          && request.resource.data.uid == uid;
        allow delete: if isAdvAdmin(adventureId);
      }
      // Réactions émotes : 1 doc par joueur (setDoc écrase). Le token affiché doit
      // appartenir à l'émetteur ou lui avoir été explicitement délégué : masquer le
      // bouton côté client ne suffirait pas à empêcher un tokenId forgé.
      match /vttEmoteReactions/{uid} {
        allow read: if inAdventure(adventureId) || isAdvAdmin(adventureId);
        allow create, update: if uid == request.auth.uid
          && canControlVttToken(adventureId, request.resource.data.tokenId);
        allow delete: if isAdvAdmin(adventureId) ||
          (inAdventure(adventureId) && uid == request.auth.uid);
      }

      // Sons & playlists (musique) : lecture membres, écriture MJ
      match /vttSons/{id} {
        allow read:  if inAdventure(adventureId);
        allow write: if isAdvAdmin(adventureId);
      }
      match /vttPlaylists/{id} {
        allow read:  if inAdventure(adventureId);
        allow write: if isAdvAdmin(adventureId);
      }

      // Conversations de GROUPE : lecture/écriture réservées à leurs membres.
      // Conversations de GROUPE et DM (type:'group'|'dm').
      // Création : l'auteur doit être dans members + être createdBy.
      // Update (tout membre) : aperçu du dernier message ; (créateur) : renommer ou
      //   gérer les membres ; (soi-même) : quitter (se retirer de members).
      // Delete : le créateur peut supprimer la conversation.
      match /chatConvos/{cid} {
        allow read:   if inAdventure(adventureId) && request.auth.uid in resource.data.members;
        allow create: if inAdventure(adventureId)
          && request.auth.uid in request.resource.data.members
          && request.resource.data.createdBy == request.auth.uid
          && (
            // DM : id déterministe dm_<uidA>_<uidB> (uids TRIÉS côté client) qui doit
            // correspondre EXACTEMENT aux 2 membres. Sans ça, un tiers pouvait créer
            // le doc dm_A_B en s'y mettant membre → interception des futurs DM A↔B.
            (cid.matches('dm_.*')
              && request.resource.data.type == 'dm'
              && request.resource.data.members.size() == 2
              && cid == 'dm_' + request.resource.data.members[0] + '_' + request.resource.data.members[1])
            // Groupe : id auto Firestore (jamais dm_*), type ≠ dm.
            || (!cid.matches('dm_.*') && request.resource.data.type != 'dm')
          );
        allow update: if inAdventure(adventureId) && request.auth.uid in resource.data.members && (
          // Aperçu du dernier message (tout membre)
          request.resource.data.diff(resource.data).affectedKeys()
            .hasOnly(['lastText', 'lastSenderName', 'lastSenderId', 'lastAt'])
          // Renommer (créateur)
          || (request.resource.data.diff(resource.data).affectedKeys().hasOnly(['name'])
              && resource.data.createdBy == request.auth.uid)
          // Gérer les membres (créateur)
          || (request.resource.data.diff(resource.data).affectedKeys().hasOnly(['members'])
              && resource.data.createdBy == request.auth.uid)
          // Quitter : le membre se retire LUI-MÊME (rien d'autre ne change)
          || (request.resource.data.diff(resource.data).affectedKeys().hasOnly(['members'])
              && !(request.auth.uid in request.resource.data.members)
              && resource.data.members.removeAll(request.resource.data.members).hasOnly([request.auth.uid])
              && request.resource.data.members.removeAll(resource.data.members).size() == 0)
        );
        allow delete: if inAdventure(adventureId) && resource.data.createdBy == request.auth.uid;
      }
      // Messages : conv « aventure » = tout membre ; conv de groupe/DM = membres du
      // doc chatConvos. Message signé par son auteur.
      // Update : (auteur) modifier/supprimer son message (text/editedAt/deleted) ;
      //   (tout membre) poser/retirer SA réaction (seule sa clé de la map reactions).
      // INDEX COMPOSITE REQUIS (sinon listener en failed-precondition, conv vide) :
      //   Collection `chatMessages` (scope Collection) — convoId ASC, at DESC.
      //   La 1re fois, la console logue un lien « create index » cliquable.
      match /chatMessages/{id} {
        allow read: if inAdventure(adventureId) && (
          resource.data.convoId == 'adventure' ||
          request.auth.uid in get(/databases/$(database)/documents/adventures/$(adventureId)/chatConvos/$(resource.data.convoId)).data.members
        );
        allow create: if inAdventure(adventureId)
          && request.resource.data.senderId == request.auth.uid
          // Borne serveur (le maxlength client est contournable par un client forgé)
          && request.resource.data.text is string
          && request.resource.data.text.size() <= 2000
          && (
            request.resource.data.convoId == 'adventure' ||
            request.auth.uid in get(/databases/$(database)/documents/adventures/$(adventureId)/chatConvos/$(request.resource.data.convoId)).data.members
          );
        allow update: if inAdventure(adventureId)
          && (
            resource.data.convoId == 'adventure' ||
            request.auth.uid in get(/databases/$(database)/documents/adventures/$(adventureId)/chatConvos/$(resource.data.convoId)).data.members
          )
          && (
            // L'auteur modifie / supprime son message
            (resource.data.senderId == request.auth.uid
              && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['text', 'editedAt', 'deleted'])
              && request.resource.data.text is string
              && request.resource.data.text.size() <= 2000)
            // Tout membre pose / retire SA réaction (seule sa clé bouge)
            || (request.resource.data.diff(resource.data).affectedKeys().hasOnly(['reactions'])
                && request.resource.data.get('reactions', {}).diff(resource.data.get('reactions', {})).affectedKeys().hasOnly([request.auth.uid]))
          );
        // Suppression : l'auteur, ou le MJ de l'aventure (modération).
        allow delete: if inAdventure(adventureId) &&
          (resource.data.senderId == request.auth.uid || isAdvAdmin(adventureId));
      }
      // Images du chat : le binaire (base64) vit ici, le message ne porte qu'un
      // imageId → la liste des messages reste légère. Mêmes garanties que les
      // messages : conv « aventure » = tout membre, groupe/DM = membres du doc convo.
      match /chatImages/{id} {
        allow read: if inAdventure(adventureId) && (
          resource.data.convoId == 'adventure' ||
          request.auth.uid in get(/databases/$(database)/documents/adventures/$(adventureId)/chatConvos/$(resource.data.convoId)).data.members
        );
        allow create: if inAdventure(adventureId)
          && request.resource.data.senderId == request.auth.uid
          && (
            request.resource.data.convoId == 'adventure' ||
            request.auth.uid in get(/databases/$(database)/documents/adventures/$(adventureId)/chatConvos/$(request.resource.data.convoId)).data.members
          );
        allow delete: if inAdventure(adventureId) &&
          (resource.data.senderId == request.auth.uid || isAdvAdmin(adventureId));
      }
      // État de lecture (badge non-lus + accusés « vu ») : map convoId→millis.
      // Lecture par tout membre (pour afficher « Vu » en DM), écriture chacun le sien.
      match /chatReads/{uid} {
        allow read:  if inAdventure(adventureId);
        allow write: if inAdventure(adventureId) && uid == request.auth.uid;
      }
      // Indicateur « écrit… » (éphémère, 1 doc par joueur) : { convoId, at }.
      // Lecture par tout membre (conv ouverte), écriture chacun la sienne.
      match /chatTyping/{uid} {
        allow read:  if inAdventure(adventureId);
        allow write: if inAdventure(adventureId) && uid == request.auth.uid;
      }
    }
  }
}
```
