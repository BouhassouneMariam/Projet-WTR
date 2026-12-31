# Conventions TypeScript

Le front et le back du projet sont écrits en TypeScript. Le front React/Vite
est dans `web/` ; l'API Node.js, ses interfaces terminal/SSH et sa configuration
sont dans `backend/`.

## Structure et responsabilités

- `backend/src/index.ts` assemble le serveur HTTP et ses routes.
- `backend/src/cli.ts` contient les interfaces client et administration en
  terminal ; `backend/src/ssh.ts` fournit les points d'entrée SSH correspondants.
- `web/src/` contient l'application React et ses modules.
- `migrations/` contient les migrations PostgreSQL numérotées.
- Garder les accès PostgreSQL paramétrés et les règles de validation à la
  frontière des routes. Ne pas enregistrer de mots de passe ou de jetons en
  clair.

## Style et types

- Utiliser `strict` TypeScript, des types explicites aux frontières et les
  types existants du framework.
- Préférer `async`/`await`, une gestion explicite des erreurs et des fonctions
  courtes adaptées à leur responsabilité.
- Conserver les noms de code en anglais et la documentation d'équipe en
  français.
- N'ajouter un commentaire que pour clarifier une règle qui n'est pas évidente
  à la lecture du code.

## Vérification

```sh
npm --prefix backend run build
npm --prefix backend run typecheck
npm --prefix web run build
```
