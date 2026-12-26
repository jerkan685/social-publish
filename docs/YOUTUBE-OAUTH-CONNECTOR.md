# Conector OAuth de YouTube Shorts

Conector servidor independiente para **YouTube Shorts** mediante **Google OAuth 2.0 + PKCE (S256)** y **YouTube Data API v3**. Mantiene su propia bóveda criptográfica (`YouTubeCredentialVault`), tabla de flujos/conexiones y cookie de retorno HTTPS, separado de Meta y TikTok.

## Requisitos y elegibilidad

- Admite **cuentas personales de Google con canal de YouTube** o Brand Accounts autorizadas interactivamente por su titular (no utiliza Service Accounts).
- Requiere un proyecto en Google Cloud con YouTube Data API v3 habilitada, cliente OAuth web y callback HTTPS exacto: `https://DOMINIO/oauth/callback/youtube`.
- Permisos mínimos obligatorios (separados por espacio): `https://www.googleapis.com/auth/youtube.readonly` y `https://www.googleapis.com/auth/youtube.upload`.
- En modo *Testing* de Google Cloud los `refresh_token` vencen a los 7 días y existe tope de 100 usuarios de prueba; para uso estable se requiere verificación de Google OAuth.

## Flujo de autorización, renovación y revocación

1. **Inicio (`beginBrowser`):** genera `state` de 256 bits (almacenado como hash SHA-256), `code_verifier` PKCE (cifrado en `sp_provider_youtube_flows` con AES-256-GCM y propósito `youtube_flow_pkce`) y ticket `__Host-sp-youtube-return` (`SameSite=Lax`, `HttpOnly`, `Secure`, TTL 300 s).
2. **Autorización:** redirige a `https://accounts.google.com/o/oauth2/v2/auth` con `access_type=offline`, `prompt=consent`, `include_granted_scopes=false`, `code_challenge` y `code_challenge_method=S256`.
3. **Canje en servidor (`YouTubeOAuthClient.exchange`):**
   - `POST https://oauth2.googleapis.com/token` con `code`, `code_verifier`, `client_id`, `client_secret`, `redirect_uri` y `grant_type=authorization_code`. Verifica `refresh_token` y scopes exactos devueltos por el servidor de tokens (nunca confía en el parámetro `scope` del callback).
   - `GET https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true` para descubrir y verificar el canal autorizado (`channelId` y `channelTitle`). Rechaza cuentas sin canal (`ineligible_account`).
4. **Almacenamiento cifrado:** persiste la credencial en `sp_provider_youtube_connections` (migración [015_youtube_oauth_protocol.sql](../db/migrations/015_youtube_oauth_protocol.sql)) cifrada con AES-256-GCM y AAD ligado a `workspaceId`, `id`, `revision`, `youtube_connection` y `configurationFingerprint`.
5. **Renovación (`refresh`):** ejecuta `grant_type=refresh_token` bajo lease/fencing, conserva el `refresh_token` existente si Google no lo rota y revalida coincidencia de `channelId`.
6. **Revocación (`revoke`):** ejecuta `POST https://oauth2.googleapis.com/revoke` con el `refresh_token` bajo lease/fencing y elimina el registro local al confirmarse.

## Pruebas

- Unitarias de protocolo, PKCE y bóveda: `apps/api/test/youtube-oauth.test.ts` y `apps/api/test/youtube-shorts.test.ts`.
- Integración PostgreSQL + HTTPS: `apps/api/test/youtube-oauth-store.integration.ts` (requiere DB local desechable `socialpublish_youtube_test`).
- Ninguna prueba automatizada contacta servidores reales de Google ni sube videos reales.
