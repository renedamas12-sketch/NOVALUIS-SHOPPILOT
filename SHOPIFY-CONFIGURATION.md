# Connexion Shopify de ShopPilot

Cette intégration synchronise manuellement les produits qui ont un SKU unique dans ShopPilot et Shopify. Elle ne supprime rien et ne crée pas encore de nouveaux produits Shopify.

## Réglages de l’application dans Shopify Dev

À saisir après le déploiement des fichiers Netlify Functions :

- Nom : `ShopPilot — Novaluis Shopping`
- Version : `v1`
- URL de l’application : `https://novaluis-shoppilot-bt2h.netlify.app/`
- Intégrer l’application dans l’interface administrateur Shopify : désactivé
- URL de redirection autorisée : `https://novaluis-shoppilot-bt2h.netlify.app/.netlify/functions/shopify-auth-callback`
- Portées : `read_products,write_products,read_inventory,write_inventory,read_locations`
- Flux d’installation hérité : désactivé

`read_products` et `read_inventory` permettent de lire les variantes et quantités; `write_products` et `write_inventory` permettent de mettre à jour prix et stocks; `read_locations` sert à choisir le lieu de stock. L’application n’accède pas aux commandes ou aux données clients.

Après création, conserver le Client ID et le Client secret uniquement dans les variables d’environnement Netlify. Ne jamais les mettre dans `index.html`, une capture d’écran ou un dépôt Git.

## Préparation Supabase

Exécuter une fois `supabase/shopify_connections.sql` dans l’éditeur SQL du projet Supabase utilisé par ShopPilot. La table garde les jetons de connexion côté serveur; aucune règle d’accès client n’est créée.

## Variables d’environnement Netlify

Dans les variables d’environnement du site, définir :

- `SHOPIFY_APP_URL` = `https://novaluis-shoppilot-bt2h.netlify.app`
- `SHOPIFY_API_KEY` = Client ID Shopify
- `SHOPIFY_API_SECRET` = Client secret Shopify (secret)
- `SUPABASE_URL` = URL du projet Supabase ShopPilot
- `SUPABASE_ANON_KEY` = clé publishable/anon du projet
- `SUPABASE_SERVICE_ROLE_KEY` = clé service_role du projet (secret)

Redéployer le site après l’ajout ou la modification des variables.

## Utilisation

1. Se connecter à ShopPilot V11, puis ouvrir **Synchroniser Shopify**.
2. Connecter le domaine de la boutique en `.myshopify.com` et approuver les portées demandées dans Shopify.
3. Choisir le lieu Shopify à utiliser pour les quantités disponibles.
4. Utiliser le bouton correspondant au sens souhaité. Chaque synchronisation demande une confirmation.

Les correspondances reposent sur un SKU identique et unique. Shopify vers ShopPilot importe titre, prix et stock du lieu choisi. ShopPilot vers Shopify met à jour le prix et le stock des variantes existantes; le titre reste géré dans Shopify. Les SKU absents ou en double sont ignorés. Les produits créés seulement dans ShopPilot ne sont pas envoyés à Shopify dans cette première version.

La synchronisation est déclenchée manuellement. Il n’y a pas de synchronisation automatique en arrière-plan.
