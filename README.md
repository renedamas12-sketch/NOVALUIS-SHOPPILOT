# NOVALUIS-SHOPPILOT

ShopPilot est une application web de gestion de boutique (produits, stocks, clients, commandes, ventes, rapports, connexion Shopify).
La V13 a ajouté une boutique partagée avec des membres invités ; la V14 ajoute les abonnements Stripe, lie le partage d’équipe au forfait Équipe et **réserve l’application principale aux abonnés**.

## Forfaits (V14)

| Forfait | Mensuel | Annuel | Comptes |
| --- | --- | --- | --- |
| Solo | 4,90 € | 49 € | 1 (propriétaire) |
| Gestion Pro | 9,90 € | 99 € | 1 (propriétaire) |
| Équipe | 19,90 € | 199 € | 5 au total : propriétaire + 4 membres |

La page **Forfaits** de `index.html` permet de choisir mensuel ou annuel, d’ouvrir le paiement Stripe Checkout et le portail client Stripe (factures, moyen de paiement, changement de forfait, résiliation).
Un abonnement actif (n’importe quel forfait) est obligatoire pour utiliser l’application principale (voir ci-dessous).
Au-delà de cet accès, seul le partage d’équipe dépend du forfait dans le code. Les différences entre Solo et Gestion Pro sont seulement affichées : aucune fonction n’est bloquée selon ces deux forfaits.

## Essai gratuit de 14 jours

Les nouveaux clients peuvent essayer Solo, Gestion Pro ou Équipe gratuitement pendant 14 jours. Les prix et les Price IDs ne changent pas.

- **Carte obligatoire.** Le checkout Stripe est créé en mode `subscription` avec `subscription_data.trial_period_days = 14` et `payment_method_collection = "always"`. Aucun prélèvement n’a lieu pendant l’essai.
- **Après 14 jours,** Stripe facture automatiquement le prix mensuel ou annuel choisi, sauf résiliation avant la fin depuis « Gérer mon abonnement ». Si aucun moyen de paiement n’est disponible, l’abonnement est annulé (`trial_settings.end_behavior.missing_payment_method = "cancel"`).
- **Fin de l’essai et accès.** Le statut `trialing` ouvre l’application. Ensuite, seul un abonnement `active` (ou `past_due` pendant les relances) garde l’accès. Un essai annulé ou impayé reverrouille l’application et renvoie vers la page Forfaits.
- **Un seul essai par compte.** Le serveur (`isTrialEligible` dans `lib/billing.ts`) vérifie à chaque checkout que le compte n’a jamais eu d’abonnement. Il consulte la ligne `billing_subscriptions` (ID d’abonnement ou statut autre que `none`), puis tous les abonnements Stripe, quel que soit leur statut, du client du compte et des clients ayant la même adresse e-mail. En cas d’erreur Stripe, l’essai est refusé par sécurité.
- **Checkout abandonné.** Un checkout abandonné ne crée pas d’abonnement : le client peut réessayer avec le même essai. Les sessions Checkout encore ouvertes sont expirées avant d’en créer une nouvelle, pour empêcher plusieurs essais en parallèle.
- **Affichage.** `GET /api/billing/status` renvoie `trial: { eligible, days }`. La page Forfaits n’affiche l’encadré d’essai (14 jours gratuits, carte demandée, facturation automatique, résiliation possible avant la fin) que si `eligible` vaut `true`. Pendant l’essai, la page indique sa date de fin et le montant qui sera facturé.
- **Membres d’équipe.** Pendant l’essai Équipe, les membres invités ont accès comme avec un abonnement payé, car `trialing` donne droit au forfait. Ils perdent l’accès si l’essai se termine sans paiement.
- **Conformité.** Dans les réglages Stripe Billing (« Manage free trial messaging »), activez l’e-mail de rappel avant la fin de l’essai, comme l’exigent les réseaux de cartes.

À vérifier en mode test sur l’aperçu de déploiement :
1. un compte neuf voit l’offre, passe en `trialing` et l’application se débloque au retour de Stripe ;
2. un ancien abonné (même résilié) ne voit pas l’offre et son checkout ne contient pas d’essai ;
3. un checkout abandonné puis relancé propose toujours l’essai ;
4. les membres d’une boutique en essai Équipe ont accès ;
5. avec une horloge de test Stripe, le prix choisi est facturé à la fin de l’essai.

## Accès à l’application : abonnement requis

Sans abonnement, tout compte peut créer un compte, se connecter, consulter la page **Forfaits** et payer. Les sections de gestion restent fermées : Accueil (tableau de bord), Produits, Dépenses, Clients, Commandes, Ventes, Rapports, Sauvegarde, Fournisseurs, vérification des stocks, réapprovisionnement et Shopify.

- **Vérification.** Après la connexion, et à chaque changement de session, `index.html` interroge `GET /api/billing/status`. L’accès n’est accordé que si le serveur renvoie un abonnement au statut `active`, `trialing` ou `past_due`.
- **Sans abonnement valide.** La page Forfaits s’affiche avec « Abonnement requis » et un bouton de souscription. C’est aussi le cas sans connexion, avec un abonnement résilié, impayé, en pause ou incomplet, ou si la vérification échoue (réseau, configuration, migration manquante).
  - Les boutons des sections portent un cadenas et mènent à la page Forfaits.
  - Un appel direct à `show()` ou aux fonctions d’action (ajout de produit, vente, sauvegarde, restauration…) est refusé.
  - La page est verrouillée dès son chargement, avant même la vérification.
- **Retour de Stripe Checkout.** Le statut est relu pendant environ une minute. Dès que le webhook a activé l’abonnement, l’application se débloque sans rechargement. Sinon, le bouton « Vérifier à nouveau » relance la vérification.
- **Membres d’équipe.** Un membre invité n’a pas besoin de son propre abonnement pour la boutique partagée : il y accède tant que le forfait Équipe du propriétaire est actif et qu’il fait partie des 4 places (`my_team_memberships()`, champ `access_active`). Pour sa propre boutique, il lui faut un abonnement à son nom.
- **Abonnés actifs.** Ils gardent toutes les fonctions de leur forfait actuel, sans changement.
- **Hors verrou.** La page Forfaits, la connexion et l’inscription, le catalogue public `catalogue-auto-tech.html` et l’Espace équipe (`employes.html`, qui applique ses propres règles de forfait) restent accessibles.

> ℹ️ Ce verrou est appliqué par l’interface de `index.html`. Les règles d’accès aux données dans Supabase (RLS) ne changent pas : un propriétaire garde l’accès à ses propres données enregistrées, abonnement ou non. Aucune donnée n’est supprimée lorsqu’un abonnement prend fin.

### Fonctions Netlify

| Point d’accès | Rôle |
| --- | --- |
| `GET /api/billing/status` | Forfait et statut du propriétaire connecté, état de la configuration (booléens seulement) |
| `POST /api/billing/checkout` | Crée la session Stripe Checkout (`{ plan: "solo"\|"pro"\|"team", interval: "month"\|"year" }`) |
| `POST /api/billing/portal` | Ouvre le portail client Stripe |
| `POST /api/billing/webhook` | Webhook Stripe, signature vérifiée ; seul endroit qui écrit l’abonnement (clé service_role) |

Le jeton de session Supabase est vérifié côté serveur auprès de Supabase Auth, et l’adresse e-mail doit être confirmée.
Le serveur choisit le Price ID à partir du forfait et de la périodicité : le navigateur n’envoie jamais de Price ID.
Aucune clé ni aucun Price ID n’est écrit dans le code.

## Configuration Stripe

1. Dans Stripe (commencez en **mode test**), allez dans **Catalogue de produits → Ajouter un produit** et créez trois produits : `ShopPilot Solo`, `ShopPilot Gestion Pro`, `ShopPilot Équipe`.
2. Pour chaque produit, ajoutez deux prix **récurrents** en EUR :
   - Solo : 4,90 € par mois et 49,00 € par an
   - Gestion Pro : 9,90 € par mois et 99,00 € par an
   - Équipe : 19,90 € par mois et 199,00 € par an

   Les prix affichés étant TTC, cochez « TTC » (taxe incluse) si vous activez Stripe Tax.
3. Copiez l’identifiant de chaque prix (`price_…`) dans la variable Netlify correspondante (voir ci-dessous).
4. Dans **Paramètres → Billing → Portail client**, activez le portail. Activez au besoin « Changer de forfait » en y ajoutant les 6 prix, ainsi que la résiliation.
5. Dans **Développeurs → Webhooks → Ajouter une destination**, saisissez l’URL :
   - production : `https://novaluis-shoppilot-bt2h.netlify.app/api/billing/webhook`
   - aperçu de déploiement (mode test) : `https://deploy-preview-<numéro>--novaluis-shoppilot-bt2h.netlify.app/api/billing/webhook`

   Sélectionnez les événements :
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`
   - `customer.subscription.paused`, `customer.subscription.resumed`
   - `invoice.paid`, `invoice.payment_failed`
6. Copiez le **secret de signature** (`whsec_…`) du webhook dans `STRIPE_WEBHOOK_SECRET`.

## Variables d’environnement Netlify

Ajoutez ces variables dans la configuration des variables d’environnement du projet, avec au minimum la portée **Functions**.
Marquez-les comme secrètes, et utilisez les clés de test pour le contexte Deploy Previews et les clés live pour la production.

| Variable | Obligatoire | Contenu |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | oui | Clé secrète Stripe (`sk_test_…` / `sk_live_…`, ou clé restreinte `rk_…`) |
| `STRIPE_WEBHOOK_SECRET` | oui | Secret de signature du webhook (`whsec_…`) |
| `STRIPE_PRICE_SOLO_MONTHLY` | oui | Price ID Solo mensuel |
| `STRIPE_PRICE_SOLO_YEARLY` | oui | Price ID Solo annuel |
| `STRIPE_PRICE_PRO_MONTHLY` | oui | Price ID Gestion Pro mensuel |
| `STRIPE_PRICE_PRO_YEARLY` | oui | Price ID Gestion Pro annuel |
| `STRIPE_PRICE_TEAM_MONTHLY` | oui | Price ID Équipe mensuel |
| `STRIPE_PRICE_TEAM_YEARLY` | oui | Price ID Équipe annuel |
| `SUPABASE_SERVICE_ROLE_KEY` | oui | Clé `service_role` (ou clé secrète `sb_secret_…`) du projet Supabase. Elle sert uniquement côté serveur et ne doit jamais apparaître dans le HTML |
| `SUPABASE_URL` | non | URL du projet Supabase (par défaut : celle déjà utilisée par l’application) |
| `SUPABASE_PUBLISHABLE_KEY` | non | Clé publique Supabase (par défaut : celle déjà utilisée par l’application) |

Tant qu’une variable obligatoire manque, la page Forfaits affiche « Configuration incomplète » et le paiement reste désactivé.
Les variables Shopify existantes (`SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, …) ne changent pas.

## Migrations Supabase

À exécuter dans l’ordre depuis **SQL Editor** (ou avec `supabase db push`) :

1. `supabase/migrations/202611300001_team_tasks.sql` (V12 : tâches d’équipe)
2. `supabase/migrations/202612010001_team_workspaces.sql` (V13 : boutique partagée)
3. `supabase/migrations/202612010002_billing_subscriptions.sql` (V14 : abonnements et règles d’équipe)

> ⚠️ **N’appliquez pas la migration V14 avant que Stripe soit prêt.** Il faut au préalable que les variables Netlify soient définies, que le webhook soit configuré et testé, et que chaque propriétaire qui partage sa boutique ait un abonnement Équipe actif.
> Dès l’application de la migration, les membres invités d’une boutique sans forfait Équipe actif **perdent l’accès** aux données et aux tâches partagées. Leurs invitations sont conservées et l’accès revient automatiquement à l’activation du forfait.

Ce que fait la migration V14 (idempotente, exécutable plusieurs fois) :

- **Table `billing_subscriptions`.** RLS : chaque propriétaire ne lit que sa propre ligne. Aucune écriture n’est possible depuis le navigateur : seul le webhook écrit, via la clé `service_role`.
- **Statuts qui donnent droit au forfait** : `active`, `trialing` et `past_due` (pendant les relances de paiement). `unpaid`, `canceled`, `incomplete`, `incomplete_expired` et `paused` retirent les droits.
- **Invitations.** Un forfait Équipe actif est requis pour inviter un membre, avec 4 membres au maximum (5 comptes en comptant le propriétaire). Un trigger le vérifie dans la base, sous verrou par boutique, ce qui empêche de dépasser la limite avec des invitations simultanées.
  - Erreurs renvoyées : `SHOPPILOT_TEAM_PLAN_REQUIRED` ou `SHOPPILOT_TEAM_SEATS_FULL`.
- **Fin de l’accès partagé.** Les politiques V13 sur `shoppilot_donnees`, `team_members` et `team_tasks`, ainsi que `is_team_manager` et `update_team_task_status`, sont remplacées par des versions qui exigent un forfait Équipe actif.
  - Seuls les 4 premiers membres invités ont accès : c’est utile si une boutique V13 en comptait davantage.
  - Le propriétaire voit toujours ses membres et peut les retirer.
- **Fonctions pour l’interface** : `team_seat_summary()` (places utilisées sur 5) et `my_team_memberships()` (invitations reçues, y compris suspendues).

Tant que la V14 n’est pas appliquée, `employes.html` garde le comportement V13. En revanche, `index.html` ne peut pas vérifier les abonnements : l’application principale reste verrouillée (page Forfaits uniquement) pour tous les comptes.

## Espace équipe

Le propriétaire invite des membres depuis `employes.html` (lien « Espace équipe »). La page affiche :

- le nombre de comptes utilisés sur 5 ;
- l’état du forfait Équipe ;
- un message clair si le forfait est requis, si le plafond est atteint, si l’adresse est déjà invitée ou si la migration manque.

Dans Supabase, sous **Authentication → URL Configuration**, ajoutez l’URL déployée de `/employes.html` aux URL de redirection autorisées et gardez la confirmation des adresses e-mail activée.
Le membre crée son compte ShopPilot avec l’adresse à laquelle il a été invité.

## Déploiement

> ⚠️ **Depuis l’ajout du contrôle d’accès, l’application principale est verrouillée pour tout compte sans abonnement actif**, y compris lorsque Stripe n’est pas configuré ou que la migration V14 manque.
> Ne publiez donc pas cette version en production avant que Stripe, les variables Netlify et la migration V14 soient prêts, et que les utilisateurs existants aient pu souscrire.

La branche `main` est publiée automatiquement en production : fusionner revient à publier.

1. Configurez Stripe et les variables Netlify (clés de test pour les Deploy Previews), en suivant les sections ci-dessus.
2. Appliquez la migration V14 en respectant l’avertissement de la section « Migrations Supabase ».
3. Sur l’aperçu de déploiement de la branche, vérifiez qu’un compte sans abonnement ne voit que la page Forfaits. Souscrivez ensuite en mode test et vérifiez que l’application se débloque au retour de Stripe.
4. Fusionnez la branche après revue pour publier en production.

## Application Android (PWA et Trusted Web Activity)

ShopPilot est installable comme application (PWA) et prêt à être empaqueté pour Android en Trusted Web Activity (TWA). Le fonctionnement de la connexion, des abonnements Stripe, de la base de données et de Shopify ne change pas.

| Fichier | Rôle |
| --- | --- |
| `manifest.webmanifest` | Nom, couleurs (`#123b86`), page de démarrage `/index.html`, affichage plein écran `standalone` et icônes |
| `icons/` | Icônes ShopPilot : `icon-192/512.png` (standard), `icon-maskable-192/512.png` (adaptatives Android), `apple-touch-icon.png`, `favicon-32.png` et sources SVG |
| `sw.js` | Service worker : met en cache **uniquement** la page hors connexion, le manifeste et les icônes |
| `offline.html` | Page affichée quand une page est ouverte sans réseau |
| `pwa-register.js` | Enregistre le service worker depuis `index.html` et `employes.html` |

**Ce qui n’est jamais mis en cache :** les pages de l’application (`index.html`, `employes.html`…), qui contiennent des données de compte et de clients, les requêtes `/api/*` et `/.netlify/*`, toutes les requêtes vers d’autres domaines (Stripe, Supabase, Shopify, CDN) et toutes les requêtes autres que GET. Les pages viennent toujours du réseau. Sans réseau, `offline.html` s’affiche à la place.

Pour forcer la mise à jour des fichiers en cache après une modification des icônes ou de la page hors connexion, augmentez `CACHE_NAME` dans `sw.js` (`shoppilot-pwa-v2`…).

### Étapes restantes pour Google Play

1. **Domaine définitif.** L’application Android est liée à un domaine. Configurez si possible le domaine personnalisé avant la publication, car changer de domaine imposera une mise à jour de l’application.
2. **Paquet Android avec Bubblewrap** (JDK 17 et SDK Android installés automatiquement par l’outil) :
   ```bash
   npm i -g @bubblewrap/cli
   bubblewrap init --manifest https://<domaine>/manifest.webmanifest
   bubblewrap build   # produit app-release-bundle.aab (Play) et app-release-signed.apk (tests)
   ```
   Choisissez un identifiant de paquet définitif (ex. `com.novaluis.shoppilot`). Conservez précieusement le keystore et ses mots de passe, hors du dépôt Git.
3. **Digital Asset Links.** Récupérez l’empreinte SHA-256 de la clé de signature : dans Play Console (Intégrité de l’application → Signature d’application), et aussi celle de la clé d’importation pour tester l’APK local (`keytool -list -v -keystore android.keystore`). Créez `.well-known/assetlinks.json` à la racine du dépôt :
   ```json
   [{
     "relation": ["delegate_permission/common.handle_all_urls"],
     "target": {
       "namespace": "android_app",
       "package_name": "com.novaluis.shoppilot",
       "sha256_cert_fingerprints": ["AA:BB:…"]
     }
   }]
   ```
   Vérifiez qu’il est servi sur `https://<domaine>/.well-known/assetlinks.json` (les en-têtes sont déjà prévus dans `netlify.toml`). Testez-le avec l’outil « Statement List Generator and Tester » de Google. Sans ce fichier valide, l’application s’ouvre avec une barre d’adresse.
4. **Paiements Google Play.** La vente d’abonnements numériques dans une application Play doit en principe passer par Google Play Billing. Vérifiez la règle Paiements de Google Play en vigueur pour votre pays avant de publier avec Stripe Checkout. Les options sont Play Billing (Digital Goods API), un programme de facturation alternative s’il est disponible, ou un parcours d’abonnement hors de l’application.
5. **Fiche Play Console.** URL de politique de confidentialité, formulaire « Sécurité des données » (e-mail, données de boutique et de clients via Supabase, paiements Stripe, Shopify), suppression de compte accessible depuis l’application et depuis le web, classification du contenu, captures d’écran et icône 512 px (`icons/icon-512.png`).
6. **Tests puis publication.** Envoyez le `.aab` en test interne, puis en test fermé (les nouveaux comptes développeur personnels doivent faire tester l’application par au moins 12 testeurs pendant 14 jours), et seulement ensuite en production. Vérifiez sur un appareil : connexion et inscription, Forfaits et retour de Stripe Checkout, connexion Shopify (OAuth), Espace équipe, mode avion (page hors connexion).
