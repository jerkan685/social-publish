# SocialPublish

**Un video, tres redes, un solo centro de control.**

SocialPublish está pensado para organizar videos verticales para **Instagram Reels**, **Facebook Reels** y **TikTok** desde una interfaz web adaptable a escritorio y móvil. Cada destino conserva su propia descripción, consentimiento, configuración y resultado.

> **Estado actual: demo funcional local.** El compositor, onboarding, historial, API NestJS, PostgreSQL, cuentas/sesiones locales, sandbox de conexiones OAuth, subida privada opcional, cola persistente y panel de métricas de ejemplo están implementados. Por defecto los resultados son simulados. Existe un modo HTTPS privado opt-in con clientes oficiales y worker de publicación por destino; requiere configuración y cuentas autorizadas y no se ha probado con proveedores reales. Las estadísticas del proveedor siguen pendientes. No exponer el stack local a Internet.

[Instalación rápida](#instalación-rápida) · [Tutorial visual](#tutorial-visual) · [Conectar redes](#conectar-redes-requisitos-reales) · [Pruebas](#pruebas-y-calidad) · [Arquitectura](#arquitectura)

![Vista real del compositor de SocialPublish en escritorio](docs/images/03-compositor.webp)

*Captura de la aplicación ejecutada localmente con datos y video sintéticos, no un diseño conceptual.*

## Qué funciona

| Función | Estado actual |
|---|---|
| Onboarding y elección de destinos | Disponible |
| Selección y vista previa de video propio | Disponible; subida privada local opcional, nunca a redes |
| Descripción general y personalizada por red | Disponible |
| Revisión previa y consentimiento explícito | Disponible |
| Publicaciones independientes, estados y reintentos | Cola persistente opcional con worker real de simulación; TikTok es borrador |
| Historial con API y PostgreSQL | Modo conectado opcional |
| Registro/login y sesión revocable; historial por workspace | Demo local o modo verificado opt-in con recuperación, relay externo pendiente de configurar |
| Conexiones de Instagram, Facebook y TikTok | Sandbox local y modo HTTPS privado con clientes OAuth independientes; credenciales y permisos reales pendientes |
| Vistas, interacciones y rendimiento | Ejemplo marcado como ficticio; métricas reales pendientes |
| Transferencia y FFprobe local aislado | Disponible en modo de medios privado |
| Object storage y worker de publicación | Storage productivo pendiente; worker privado opt-in con fixtures, sin verificación real |

## Instalación rápida

### 1. Requisitos

- Git y Node.js **24 LTS** (con npm) para desarrollo sin Docker.
- Docker Engine / Docker Desktop con **Compose 2.24.4+** para el stack integrado con PostgreSQL.
- FFmpeg y Chromium/Playwright si se ejecutan pruebas de navegador.

```sh
git clone https://github.com/jerkan685/social-publish.git
cd social-publish
node --version
docker compose version
```

### 2. Probar la interfaz sin cuentas ni base de datos

```sh
npm run install:apps
npm run dev:web
```

Abrir **http://localhost:3000**. El modo predeterminado simula las operaciones en el navegador y no requiere cuentas de Meta o TikTok. El historial de este modo no se mezcla con el historial persistente del backend.

Para explorar la API de referencia en modo memoria, en otra terminal:

```sh
npm run start:api
```

Consultar http://127.0.0.1:3001/v1/health. En este modo esa API es independiente del panel; para unirlos usar el siguiente flujo.

### 3. Docker: cuentas + historial persistente + conexiones de prueba (recomendado)

Generar **solo en tu máquina** los tres secretos locales con Node. El comando también funciona en Windows PowerShell: no muestra secretos ni reemplaza los que ya existen.

```sh
node -e "const fs=require('node:fs');const c=require('node:crypto');fs.mkdirSync('.local-secrets',{recursive:true,mode:448});for(const f of ['demo-db-password','demo-api-key','demo-oauth-vault-key']){try{fs.writeFileSync('.local-secrets/'+f,c.randomBytes(32).toString('hex'),{flag:'wx',mode:384})}catch(e){if(e.code!=='EEXIST')throw e}}"
```

En Linux/macOS, permitir que el UID sin privilegios del contenedor lea los archivos montados y mantener privado el directorio padre:

```sh
chmod 700 .local-secrets
chmod 444 .local-secrets/demo-db-password .local-secrets/demo-api-key .local-secrets/demo-oauth-vault-key
```

En Windows, conservar el ACL privado de tu cuenta. **No regenerar la contraseña de la base ni la clave de cifrado mientras se conserven datos, y no subir estos archivos a Git.**

Levantar los servicios:

```sh
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml -f compose.auth.yaml -f compose.oauth.yaml up --build -d --wait
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml -f compose.auth.yaml -f compose.oauth.yaml ps
```

Abrir **http://127.0.0.1:3000**. Solo el frontend publica un puerto local; la API y la base permanecen en redes internas y utilizan secretos montados. No exponer el frontend a Internet.

Para diagnosticar:

```sh
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml -f compose.auth.yaml -f compose.oauth.yaml logs -f web api
```

Para detener **sin perder los datos**:

```sh
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml -f compose.auth.yaml -f compose.oauth.yaml down
```

No utilizar `down -v` salvo que se quiera eliminar deliberadamente la base y el historial local.

### 4. Elegir el entorno adecuado

| Entorno | Archivos Compose |
|---|---|
| Demo de navegador | `compose.yaml` |
| API con PostgreSQL, panel independiente | `compose.yaml` + `compose.persistence.yaml` |
| Panel + API + PostgreSQL, workspace común | Los anteriores + `compose.connected.yaml` |
| Panel + API + PostgreSQL con cuentas y workspaces | Los anteriores + `compose.auth.yaml` |
| Sandbox OAuth de prueba, sin acceso externo | Los anteriores + `compose.oauth.yaml` |
| Subida de video real y validación privada local | Los anteriores + `compose.media.yaml` |
| Cola durable y reintentos por destino (simulación) | Los anteriores + `compose.queue.yaml` |

Ver [Docker y desarrollo](docs/DOCKER.md), [demo conectada](docs/CONNECTED-DEMO.md), [persistencia](docs/PERSISTENCE-DEMO.md), [autenticación](docs/AUTH-DEMO.md) y [conexiones de prueba](docs/OAUTH-SANDBOX.md) para comandos alternativos y diagnóstico.

### 5. Probar transferencia privada real

Para enviar los bytes del archivo al servidor local y verificar el formato mediante FFprobe aislado, añadir la capa opcional [medios privados](docs/PRIVATE-MEDIA.md):

```sh
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml -f compose.auth.yaml -f compose.oauth.yaml -f compose.media.yaml up --build -d --wait
```

Usar los mismos seis archivos para detener con `down`. API y validador comparten un volumen privado; el validador no tiene red ni credenciales. Los videos vencen a las 24 horas, tienen cuota local y pueden eliminarse desde Cuentas → Biblioteca de videos. La publicación sigue siendo simulada.

![Biblioteca privada real en móvil después de verificar un archivo sintético](docs/images/media-biblioteca.webp)

### 6. Procesar publicaciones mediante la cola durable

Añadir la capa de [cola y worker local](docs/QUEUE-DEMO.md):

```sh
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml -f compose.auth.yaml -f compose.oauth.yaml -f compose.media.yaml -f compose.queue.yaml up --build -d --wait
```

El API responde 202 al encolar, cada destino tiene su job persistente, y el worker puede detenerse/reanudarse sin repetir el lote. Reintentos acotados solo ante rechazo definitivo; un resultado incierto no se vuelve a enviar. Consultar historial y trazabilidad. La publicación permanece simulada.

![Cola real de escritorio: resultado incierto de Instagram, destinos exitosos y trazabilidad por intento](docs/images/cola-publicacion.webp)

### Variables de configuración

Compose configura los valores apropiados. Las variables de secreto apuntan a **archivos**, no a valores pegados en Git. Sin Docker, ambos procesos deben recibir los ajustes de gateway y auth y la API debe apuntar a una base local creada previamente.

| Variable | Uso habitual |
|---|---|
| `SOCIAL_WEB_PORT` | Puerto local publicado del front; por defecto `3000` |
| `SOCIAL_PERSISTENCE` | `memory` (predeterminado) o `postgres` |
| `SOCIAL_DB_HOST`, `SOCIAL_DB_PORT` | `db`, `5432` en Compose; `127.0.0.1` en desarrollo local |
| `SOCIAL_DB_NAME`, `SOCIAL_DB_USER` | `socialpublish_demo`, `social_demo` en Compose |
| `SOCIAL_DB_PASSWORD_FILE` | Secreto montado en API; `/run/secrets/demo_db_password` en Compose |
| `SOCIAL_DB_SECRET_FILE` | Archivo de contraseña en el host para Compose |
| `SOCIAL_DEMO_GATEWAY_MODE` | `container` en Compose o `local` sin Docker; desactivado por defecto |
| `SOCIAL_DEMO_KEY_FILE` | Archivo del secreto del gateway; `/run/secrets/demo_api_key` dentro del contenedor, o archivo del host al invocar Compose |
| `SOCIAL_AUTH_MODE` | `local` activa cuentas en front/API y exige gateway + PostgreSQL |
| `SOCIAL_OAUTH_MODE` | `sandbox` activa conexiones de prueba en front/API; exige auth |
| `SOCIAL_OAUTH_VAULT_KEY_FILE` | Archivo de clave de cifrado AES-GCM montado solo en API |
| `SOCIAL_MEDIA_MODE` | `local` habilita transferencia privada y requiere auth |
| `SOCIAL_MEDIA_ROOT` | Ruta absoluta del volumen privado en API y validador |
| `SOCIAL_QUEUE_MODE` | `local` activa cola de simulación durable, requiere medios privados |

## Tutorial visual

Las capturas se obtuvieron ejecutando la interfaz del repositorio en Chromium con una cuenta ficticia y un video de prueba sin contenido de terceros.

### 1. Crear cuenta o iniciar sesión

En el stack autenticado, elegir **Crear una cuenta de demo**, con un correo ficticio y una contraseña exclusiva de prueba (15 caracteres como mínimo y 128 bytes como máximo). El registro de demo crea un workspace privado; el login permite volver a su historial. La demo no verifica correo; el [modo de cuenta verificada](docs/ACCOUNT-SECURITY.md) es un opt-in separado y requiere un relay configurado.

![Pantalla real de inicio de sesión](docs/images/01-login.webp)

### 2. Completar la guía de inicio

Seleccionar **Comenzar** y elegir las redes a utilizar en la demo. La guía recuerda el progreso por navegador/workspace, se puede saltar y reabrir. Elegir destinos no autoriza cuentas reales.

![Onboarding con selección independiente de redes](docs/images/02-onboarding.webp)

### 3. Preparar un video

1. Ir a **Nueva publicación**.
2. Elegir Instagram, Facebook, TikTok o los destinos que correspondan.
3. Seleccionar un video propio. En la demo se admiten MP4, MOV o WebM hasta 100 MB y 3 minutos. Usar preferentemente video vertical.
4. Escribir una descripción general o personalizarla en la pestaña de cada red.
5. Ver la vista previa y pulsar **Revisar publicación**.

En modo conectado se registra la huella SHA-256 y datos de la solicitud. Con el modo de medios activado, los bytes se transfieren al almacenamiento local privado y el formato se comprueba con un validador aislado. **No se transfieren a terceros ni se guarda nombre/caption en PostgreSQL**.

![Compositor real con video y descripción de ejemplo](docs/images/03-compositor.webp)

### 4. Revisar y confirmar

El cuadro final muestra el contenido y destino de la simulación. Hay que aceptar el consentimiento antes de pulsar **Simular publicación**. Este paso no crea contenido público.

![Revisión real de una publicación simulada](docs/images/04-revision.webp)

### 5. Consultar historial por destino

Cada red usa su propio estado. Un borrador de TikTok no equivale a una publicación pública. En la demo de navegador se pueden ensayar rechazos parciales y resultados inciertos. En modo conectado, ante un resultado incierto, consultar el historial y reintentar solo con la clave/payload originales; no iniciar otra publicación. En modo autenticado, el historial se guarda en PostgreSQL y se verifica sesión/workspace por consulta.

![Historial persistente con resultados separados y simulados](docs/images/05-historial.webp)

### 6. Consultar métricas

Ir a **Métricas**. Los gráficos de **Ver ejemplo de métricas** son ficticios, se muestran como tales y permiten ver reproducciones, interacciones y desglose por red. Los datos reales dependerán de permisos de lectura y adaptadores oficiales.

![Panel de métricas con valores explícitamente de ejemplo](docs/images/06-metricas.webp)

### 7. Revisar cuentas y conexiones

Abrir **Cuentas**. Instagram, Facebook y TikTok se administran por separado. En el sandbox, pulsa **Simular conexión** en una red, concede o deniega los permisos de prueba y verifica el estado. Puedes reautorizar y desconectar solo una red; al recargar el estado permanece en PostgreSQL. No es un login de proveedor ni se solicitan credenciales reales. Elegir destinos en el compositor no equivale a conectar una cuenta. Ver [sandbox OAuth](docs/OAUTH-SANDBOX.md).

![Panel de conexiones con tres redes independientes](docs/images/oauth-cuentas.webp)

![Confirmación local de permisos OAuth de Instagram de prueba](docs/images/oauth-autorizacion.webp)

![Resultados de conexión de prueba por plataforma](docs/images/oauth-conexiones-activas.webp)

### 8. Utilizar el panel desde el móvil

La interfaz usa navegación responsive y las opciones se adaptan a la pantalla. Es una aplicación web; no es una app nativa publicada en Google Play o App Store.

![Vista móvil real del panel a 390 píxeles](docs/images/08-movil.webp)

## Conectar redes: requisitos reales

**Avance TikTok:** el [conector OAuth de servidor](docs/TIKTOK-OAUTH-CONNECTOR.md) ya prepara intercambio, renovación, revocación y cifrado versionado. Está desactivado; incluye persistencia cifrada, estados durables y renovación/revocación con fencing, y callback HTTPS probado con Chromium; aún requiere montaje ante un dominio TLS real, emisor de sesión productivo y revisión/credenciales reales. Las pruebas usan solo fixtures.

### Instagram Reels

1. Registrar una app en [Meta for Developers](https://developers.facebook.com/apps/), usando la API de Instagram con Instagram Login para una cuenta profesional elegible (Business/Creator).
2. Configurar el redirect OAuth **HTTPS exacto** y los permisos `instagram_business_basic` y `instagram_business_content_publish`; solicitar acceso/revisión para usuarios fuera del entorno de pruebas.
3. La cuenta debe conceder permisos independientemente. El backend validará callback, custodiará las credenciales y mostrará la cuenta seleccionada.
4. El envío real crea un contenedor Reels, consulta su estado y publica cuando está listo. La recepción de bytes no significa publicación.

[Documentación oficial de Instagram Content Publishing](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/content-publishing/)

### Facebook Reels

1. Crear/configurar el producto oficial de Facebook Login en Meta y obtener acceso a una **página administrada de Facebook**, no a un perfil personal arbitrario.
2. Registrar redirect HTTPS y solicitar permisos de gestión/publicación necesarios: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts` para el flujo inicial. Verificar páginas y capacidades que autoriza el usuario.
3. Usar su propia conexión y credenciales, separadas de Instagram. El backend validará la página y conservará estado del envío.

[Meta Graph API: Page video reels](https://developers.facebook.com/docs/graph-api/reference/page/video_reels/)

### TikTok

1. Registrar una app web en [TikTok for Developers](https://developers.tiktok.com/), solicitar Login Kit + Content Posting API y configurar redirect OAuth HTTPS.
2. Solicitar solo scopes necesarios. Borradores: `user.info.basic` y `video.upload` autorizados (el usuario termina el post en TikTok). Direct Post: `video.publish`, elegibilidad, consentimiento y auditoría del proveedor para visibilidad pública.
3. Mostrar el estado correcto. Borrador, subida y procesamiento **no** son publicación. Las políticas y aprobación dependen de TikTok y del caso de uso.
4. Presentar una integración real funcional para revisión. Estas capturas de demo no constituyen evidencia de publicación ni son suficientes para App Review.

[Login Kit web](https://developers.tiktok.com/docs/en/login-kit-web) · [Content Posting API](https://developers.tiktok.com/docs/en/content-posting-api-overview) · [Checklist de revisión TikTok](docs/TIKTOK-REVIEW-CHECKLIST.md)

**No se necesita crear apps ni introducir secretos reales para probar SocialPublish localmente.** El sandbox actual comprueba el estado OAuth, expiración, scopes, cifrado, revocación local y aislamiento; la habilitación de credenciales reales, callbacks HTTPS, canje de tokens, selección de cuentas y conectores reales es una fase separada. Nunca compartir Client Secret, App Secret, Page Token, access/refresh tokens ni credenciales de redes en GitHub, capturas o frontend. Revalidar [las APIs y sus limitaciones](docs/PLATFORM-APIS.md) con sus fuentes oficiales antes de activar adaptadores.

## Pruebas y calidad

Instalar las dependencias fijadas:

```sh
npm run install:apps
npm run test:all
```

Para E2E instalar FFmpeg (según el sistema) y Chromium de Playwright, desde la raíz:

```sh
npm --prefix apps/web exec -- playwright install chromium
npm run test:browser
npm run test:connected
```

Las suites conectadas arrancan Next.js y NestJS locales con videos sintéticos. No usan redes ni cuentas de terceros. Para un Chromium existente, definir `CHROMIUM_PATH` con la ruta ejecutable.

| Comando | Cobertura |
|---|---|
| `npm test` | Dominio, consentimiento y estados por destino |
| `npm run test:api` | API HTTP, validación y contratos |
| `npm run test:web` | Lógica del frontend |
| `npm run build:web` | Build de producción Next.js/TypeScript |
| `npm run test:all` | Dominio, API, web, build, docs y seguridad |
| `npm run test:browser` | Playwright, UX escritorio/móvil y simulación |
| `npm run test:connected` | Playwright integrado, historial y replay |
| `npm run test:postgres` | SQL real, solo DB de prueba `socialpublish_test` |
| `npm run test:auth:postgres` | Auth+SQL real, solo DB de prueba `socialpublish_auth_test` |
| `npm run test:auth:browser` | Login, cookie HttpOnly, aislamiento y logout; DB `socialpublish_auth_test` |
| `npm run test:oauth:postgres` | Estados, permisos, cifrado y replay; DB `socialpublish_oauth_test` |
| `npm run test:oauth:browser` | Consentimiento por red, denegación/desconexión, aislamiento; DB `socialpublish_oauth_test` |
| `npm run test:media:postgres` | Bytes, hash, FFprobe, aislamiento y replay; DB `socialpublish_media_test` |
| `npm run test:media:browser` | Video sintético real, biblioteca, eliminación; DB `socialpublish_media_test` |
| `npm run test:queue:postgres` | Jobs, leases, reintentos, concurrencia; DB `socialpublish_queue_test` |
| `npm run test:queue:browser` | Worker real de simulación, recuperación e historial; DB `socialpublish_queue_test` |
| `npm run test:security` | Preflight de configuración y secretos |
| `npm run check:docs` | Markdown, skills y referencias locales |

Los tests PostgreSQL requieren una instancia local **desechable**, el archivo de contraseña y las variables `SOCIAL_TEST_DB_NAME`, `SOCIAL_TEST_DB_USER`, `SOCIAL_TEST_DB_PORT`, `SOCIAL_TEST_DB_PASSWORD_FILE`; auth SQL usa además `SOCIAL_AUTH_TEST_DB_NAME=socialpublish_auth_test`. Para auth browser usar la configuración `SOCIAL_DB_*` exclusivamente sobre esa misma base de prueba. OAuth SQL usa `SOCIAL_OAUTH_TEST_DB_NAME=socialpublish_oauth_test` y OAuth browser usa `SOCIAL_DB_NAME=socialpublish_oauth_test`. Ver [persistencia](docs/PERSISTENCE-DEMO.md), [auth local](docs/AUTH-DEMO.md) y [workflow QA](.github/workflows/qa.yml) para la preparación.

Ver [GitHub Actions](https://github.com/jerkan685/social-publish/actions) para resultados actualizados de QA y Docker. Los workflows no despliegan ni publican contenido en redes.

## Arquitectura

Monorepo TypeScript con independencia por destino, idempotencia, trazabilidad y fronteras de seguridad.

```mermaid
flowchart LR
  A[Navegador: compositor y métricas] --> B[Next.js: gateway local]
  B --> C[NestJS: sesión, validación e historial]
  C --> D[(PostgreSQL: resultados y cola de demo)]
  D <--> E[Worker durable simulado]
  E -. integración oficial pendiente .-> F[Instagram]
  E -. integración oficial separada .-> G[Facebook]
  E -. integración oficial separada .-> H[TikTok]
```

Las líneas punteadas representan trabajo de producción pendiente, no conexiones activas.

```text
apps/
  web/           # Next.js + React, UI y gateway privado
  api/           # NestJS, contratos HTTP, auth y persistencia
packages/
  domain/        # Reglas de dominio y estados por destino
db/
  migrations/    # Migraciones PostgreSQL checksummed
infra/
  docker/        # Imágenes de runtime y desarrollo
scripts/         # QA, documentación y seguridad
docs/            # Arquitectura, roadmap, decisiones y capturas
```

Seguridad de demo: cookie HttpOnly/SameSite Strict, contraseñas con scrypt y salt, token de sesión con hash/expiración, estado OAuth de un solo uso y credencial sintética cifrada con AES-GCM, aislamiento de workspace, límites de payload, validación de origen y reintentos idempotentes. El modo HTTPS privado incorpora límites compartidos de API, controles de origen y cookies seguras. Antes de producción se requieren OAuth real validado, roles, RLS, almacenamiento productivo, observabilidad y revisión externa. Reportar vulnerabilidades según [SECURITY.md](SECURITY.md).

## Resolución de problemas

| Síntoma | Revisar |
|---|---|
| No aparece login | Usar también `compose.auth.yaml`; el modo predeterminado no requiere cuenta |
| Frontend indica API no disponible | Verificar `docker compose ... ps`, logs y secretos legibles |
| PostgreSQL no autentica | No regenerar el secreto mientras se conserva el volumen anterior |
| El video no se abre | Revisar tamaño, duración, formato y compatibilidad del navegador |
| No aparece Simular conexión | Usar también `compose.oauth.yaml` y generar la clave de prueba privada |
| Cuentas sociales reales pendientes | Estado esperado mientras no se habiliten adaptadores y aprobaciones |
| TikTok queda en borrador | La demo no publica; un futuro borrador autorizado se completará en TikTok |
| Puerto 3000 ocupado | Definir `SOCIAL_WEB_PORT` antes de levantar Compose, sin abrir a Internet |

## Documentación y colaboración

- [Plan maestro y backlog](docs/MASTER-PLAN.md), [roadmap](docs/ROADMAP.md), [arquitectura](docs/ARCHITECTURE.md) y [estado de implementación](docs/IMPLEMENTATION-STATUS.md).
- [Flujo OAuth del panel](docs/OAUTH-UX-FLOW.md), [onboarding](docs/ONBOARDING-MVP-GATE.md), [métricas](docs/ANALYTICS.md) y [limitaciones de proveedores](docs/PLATFORM-APIS.md).
- [API local](apps/api/README.md), [frontend](apps/web/README.md), [Docker](docs/DOCKER.md), [persistencia](docs/PERSISTENCE-DEMO.md), [gateway](docs/CONNECTED-DEMO.md), [auth demo](docs/AUTH-DEMO.md), [OAuth sandbox](docs/OAUTH-SANDBOX.md).
- [Plan QA](docs/QA-TEST-PLAN.md), [evidencia inicial](docs/QA-RESULTS.md), [auditoría Playwright](docs/QA-PLAYWRIGHT-EXPANSION.md), [QA de seguridad](docs/QA-SECURITY-RESULTS.md), [amenazas y gates](docs/SECURITY-THREAT-MODEL.md), [errores y reconciliación](docs/ERROR-HANDLING.md) y [operaciones](docs/OPERATIONS-RUNBOOK.md).
- [Reglas y skills de desarrollo](AGENTS.md), [política de seguridad](SECURITY.md).

Trabajar con ramas y PRs revisados. No almacenar tokens ni medios privados, no automatizar sitios de redes y no ejecutar pruebas que produzcan publicaciones reales sin consentimiento del titular y configuración autorizada.

### Seguridad de la prueba privada

Ver [gate de seguridad y protección de API](docs/PRODUCTION-HARDENING.md), [verificación y recuperación de cuentas](docs/ACCOUNT-SECURITY.md) y [renovación OAuth independiente](docs/OAUTH-RENEWAL.md). No equivale a un despliegue productivo ni autoriza enviar contenido.

### Prueba privada de conexiones OAuth HTTPS

El [procedimiento de conexión desde el panel](docs/MVP-CONNECTION-TRIAL.md) integra tres rutas reales independientes en un mismo origen HTTPS. El modo connections no publica; el modo publish_trial añade el worker oficial opt-in. Ambos requieren aplicaciones de prueba, credenciales y configuración autorizada, y ninguno fue comprobado con cuentas de proveedores reales.
