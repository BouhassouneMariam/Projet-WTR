# Comptes et utilisateurs

Les routes d'authentification de l'API TypeScript gèrent l'inscription, la
confirmation par e-mail, la connexion et la récupération du mot de passe. Les
codes expirent après 15 minutes ; Mailpit reçoit les e-mails en développement.

## Terminal client

```powershell
npm --prefix backend run client
```

Le terminal permet de créer un compte, confirmer le code reçu, se connecter,
consulter le catalogue, le panier et les commandes. L'API refuse la connexion
d'un compte non confirmé. Les mots de passe doivent contenir de 8 à 256 octets.

## Administration des utilisateurs

```powershell
npm --prefix backend run admin
```

Les routes de gestion exigent un jeton administrateur. Les réponses n'incluent
jamais le mot de passe ou son empreinte.

| Méthode | Route | Corps / résultat |
| --- | --- | --- |
| GET | `/api/admin/users?role=customer` | Liste ; filtre `role` facultatif |
| GET | `/api/admin/users/{id}` | Fiche utilisateur |
| POST | `/api/admin/users` | `email`, `password`, `role`, `is_confirmed` |
| PATCH | `/api/admin/users/{id}` | Champs modifiables `email`, `role`, `is_confirmed` |
| POST | `/api/admin/users/{id}/confirm` | Confirmer sans code |
| DELETE | `/api/admin/users/{id}` | Désactiver le compte |

La suppression est logique : elle désactive le compte et révoque ses jetons
sans supprimer l'historique de commandes. L'accès administrateur est restreint
au rôle `admin`.

## SSH

Le serveur SSH client valide les identifiants du compte par l'API et ne fournit
que l'interface applicative. Le serveur SSH administrateur exige une clé
publique autorisée. Aucun des deux serveurs ne donne accès à un shell système.
Consultez les étapes de configuration dans
[Produits et panier](produits-panier.md#ssh-client) et
[Commandes et paiement](commandes.md#accès-ssh-administrateur).
