# NOVALUIS-SHOPPILOT

ShopPilot V11 est une application web de gestion de boutique. La branche feature/equipe-v12 ajoute un premier espace d’équipe pour attribuer des tâches et suivre leur avancement.

## Mise en place de l’espace équipe

1. Dans Supabase, ouvrez SQL Editor et exécutez le fichier supabase/migrations/202611300001_team_tasks.sql.
2. Dans Authentication → URL Configuration, ajoutez l’URL déployée de /employes.html aux URL de redirection autorisées.
3. Gardez la confirmation des adresses e-mail activée. Les employés utilisent un compte ShopPilot avec la même adresse e-mail que celle à laquelle le responsable attribue la tâche.
4. Depuis Espace équipe, le responsable crée une tâche avec l’adresse de l’employé. Aucun e-mail d’invitation n’est envoyé automatiquement : le responsable transmet le lien /employes.html à l’employé.
5. L’employé se connecte, consulte les tâches qui lui sont affectées et met à jour leur statut. Le responsable voit les changements avec Actualiser les tâches.

Les règles Supabase RLS limitent chaque employé aux tâches affectées à son adresse e-mail et chaque responsable aux tâches qu’il a créées. Cette première version partage les tâches; elle ne donne pas accès aux produits, clients ou ventes du responsable.

## Déploiement

Cette branche de travail n’a pas été publiée. Après revue et fusion, appliquer la migration Supabase puis publier la mise à jour Netlify.
