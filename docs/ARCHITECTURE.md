# Arquitectura v0.1 — SocialPublish

Fecha: 2026-12-24. Estado: arquitectura objetivo; ver [estado de implementación](IMPLEMENTATION-STATUS.md) para el prototipo local y los componentes pendientes.

## Objetivo

Una sola subida por pieza de contenido. El usuario conecta cuentas autorizadas, selecciona destinos, edita un texto base y variaciones por red, previsualiza, acepta y publica. Las tres tareas corren independientemente; no hay transacción atómica entre redes. Una red puede tardar o necesitar intervención mientras las otras terminan.

**Decisión de cuenta:** OAuth y conexiones separados para Instagram, Facebook y TikTok; nunca vincular las dos de Meta como una conexión conjunta. Cada red mantiene identidad, consentimiento, scopes, credenciales, estado y revocación propios.

MVP web responsive para escritorio y móvil. Empezar por videos cortos verticales, sin edición audiovisual avanzada, sin IA obligatoria y sin aplicaciones nativas. Diseñar multiusuario desde el origen para poder ofrecerlo a negocios y creadores. La publicación de cuentas personales no se promete: depende del proveedor.

## 1. Stack

| Capa | Elección | Motivo |
| --- | --- | --- |
| Lenguaje | TypeScript estricto en Node.js 24 LTS | Compartir contratos y aprovechar experiencia Node/Nest |
| Web | Next.js + React | Panel, video preview, OAuth y estado de publicaciones |
| API | NestJS modular | Separar casos de uso, adaptadores, validación y permisos |
| Worker | Proceso Node independiente | Subidas, FFmpeg, cron y reconciliación sin bloquear HTTP |
| Datos | PostgreSQL + migraciones SQL | Consistencia de lotes, seguridad por tenant, cola durable |
| Medios | S3 compatible (MinIO local) | Una subida directa del navegador, URLs firmadas y lifecycle |
| Video | FFprobe + FFmpeg | Validación y variantes de resolución/codec aisladas |
| Testing | Node/Jest para dominio, integración PostgreSQL y Playwright | Pruebas de estados, OAuth, upload, UX y fallos controlados |
| Deploy inicial | Docker Compose para web, API, worker, Postgres y storage | Costos bajos, escalado gradual |
| Redis | Diferido | Añadir solo si la medición de carga demuestra necesidad |

No se fijan versiones exactas de dependencias aún no instaladas. Fijar versiones y lockfile al incorporar cada servicio. El núcleo v0.1 corre sobre Node 24 sin paquetes externos. El prototipo NestJS y Next.js tiene lockfiles separados y utiliza exclusivamente simulación; no equivale a las integraciones ni a la infraestructura productiva descritas aquí.

## 2. Topología

```mermaid
flowchart TD
  UI[Web Next.js] --> API[API NestJS]
  UI -->|PUT firmado| S3[Object storage]
  API --> PG[(PostgreSQL)]
  API --> S3
  PG --> W[Worker: leases y reintentos]
  W --> F[FFprobe / FFmpeg]
  F --> S3
  W --> IG[Instagram adapter]
  W --> FB[Facebook adapter]
  W --> TT[TikTok adapter]
  IG --> R[Reconciliación de estado]
  FB --> R
  TT --> R
  R --> PG
  API -->|SSE o polling| UI
```

La API no carga videos completos en RAM. El navegador sube directo al almacenamiento con una URL de PUT para un key aleatorio asignado por el backend. El API registra media en estado UPLOADING hasta verificar existencia, tamaño y hash, y el worker valida contenedor/codec/duración. No permitir URLs externas arbitrarias en el MVP.

## 3. Estructura del monorepo

- `apps/web`: onboarding, cuentas, biblioteca, compositor, historial, estados y reintentos.
- `apps/api`: auth, workspaces, connections, media, publications, scheduling, webhooks.
- `apps/worker`: preparación de video, cola, adaptadores de plataforma, polling, cleanup.
- `packages/domain`: entidades, transiciones, contratos de adaptadores (núcleo inicial existente).
- `packages/contracts`: esquemas DTO y errores compartidos.
- `packages/connectors/{instagram,facebook,tiktok}`: OAuth, cliente HTTP y status mapping.
- `infra`: Docker Compose, migraciones, secretos inyectados y backups.
- `docs`: ADR, políticas de proveedor, matriz QA.

Monolito modular API, no microservicios prematuros. La API y el worker pueden compartir escala al principio y luego ejecutarse por separado. Los módulos no acceden directamente a tablas de otro módulo sin servicio/repositorio explícito.

## 4. Modelo persistente

| Entidad | Datos principales |
| --- | --- |
| users / workspaces / memberships | IDs, rol(owner/admin/editor/viewer), estado de pertenencia |
| connections | workspace_id, platform, external_account_id, display_name, scopes, estado de autorización |
| credentials | connection_id, encrypted_access_token, encrypted_refresh_token, expires_at, key_version |
| media_assets | workspace_id, storage_key, sha256 calculado, bytes, duración, codec, dimensiones, stage |
| renditions | asset_id, version de perfil, storage_key, hash, metadata |
| publications | workspace_id, asset_id, idempotency_key, payload_digest, created_by, scheduled_at UTC |
| publication_targets | workspace_id, publication_id, connection_id, platform, caption, mode, choice, consent snapshot, status, remote_id, last_error |
| delivery_jobs | target_id, step, due_at, attempts, lease_token, lease_until, fencing_version, retry_after |
| delivery_events | target_id, event type, source, provider_event_id, occurred_at, sanitized metadata |
| oauth_states | state hash, initiating user/workspace, provider, PKCE verifier, expires_at, consumed_at |

Restricciones: FK compuestas con workspace_id; unique(workspace_id, idempotency_key); unique(publication_id, connection_id); unique(provider, external_event_id) cuando exista; nullable remote id con índices por conexión. Cada target puede tener distintos datos, pero jamás otra cuenta o asset de otro tenant. En cada endpoint verificar membership aunque el ID sea UUID; RLS como defensa adicional. El almacenamiento usa claves ligadas al workspace, no rutas provistas por clientes.

## 5. Flujo y consistencia

1. Subir y preparar video; almacenar original privado, sha256 y variantes. Validar compatibilidad de todos los destinos.
2. Seleccionar cuentas, captions, modo y privacidad de cada destino. Mostrar preview y avisos. Para TikTok Direct consultar creator info justo antes de confirmar; si cambia, pedir nueva confirmación.
3. Registrar snapshot inmutable del contenido, opciones exactas, actor y consentimiento. Crear batch + targets + jobs en una sola transacción; responder 202 con ID.
4. Worker toma jobs disponibles con `SELECT ... FOR UPDATE SKIP LOCKED`, lease con vencimiento, fencing token y renovación. Separar transacciones cortas de llamadas HTTP. No hacer dos llamadas simultáneas para el mismo destino.
5. Persistir identificadores remotos/sesiones al terminar cada fase. Reintentos de polling y transferencias idempotentes cuando el proveedor lo permita. Cualquier timeout ambiguo de inicialización/publicación va a UNCERTAIN; reconciliar antes de volver a enviar. Un lease vencido durante una llamada irreversible no convierte automáticamente el job en QUEUED.
6. Procesar confirmaciones reales del proveedor; ni HTTP 200 ni upload completado equivalen a post visible. Registrar IDs, timestamps y URL si existe.
7. UI presenta estados por red, permite cancelar únicamente trabajos no enviados, reintentar fallos definitivos y resolver permisos/consentimiento. Nunca publicar otra vez las redes exitosas.

### Estados

QUEUED → PROCESSING → SUBMITTED → PUBLISHED / DRAFT_READY / FAILED.
PROCESSING → RETRY_WAIT (solo rechazo inequívoco o fase idempotente) → PROCESSING.
PROCESSING → UNCERTAIN (resultado remoto desconocido) → reconciliación / ACTION_REQUIRED.
QUEUED o RETRY_WAIT → CANCELLED antes de efecto externo.
ACTION_REQUIRED exige renovar autorización/confirmación o un nuevo intento explícito y auditable.

Estado general derivado, no independiente: PUBLISHED_ALL, COMPLETED_WITH_DRAFTS, IN_PROGRESS, PARTIAL, ATTENTION_REQUIRED, FAILED, CANCELLED. El core actual es referencia in-memory; la API tiene [persistencia demo PostgreSQL](PERSISTENCE-DEMO.md) opcional para resultados e idempotencia, no leases, snapshots productivos, polling ni comprobación externa.

## 6. API de aplicación prevista

- GET /v1/connections
- POST /v1/connections/:platform/authorize + GET callback OAuth
- DELETE /v1/connections/:id (revocar/congelar nuevos envíos)
- POST /v1/media/uploads (URL firmada, expiry, key y límites)
- POST /v1/media/:id/complete
- GET /v1/media/:id
- POST /v1/publications/preflight
- POST /v1/publications (Idempotency-Key; contenido y confirmación)
- GET /v1/publications/:id
- GET /v1/publications?cursor=...
- POST /v1/publications/:id/targets/:targetId/retry (solo si seguro)
- POST /v1/publications/:id/cancel
- GET /v1/publications/:id/events (SSE autenticado con fallback polling)
- POST /v1/webhooks/:provider (firma y replay protection)

Validar DTOs, error codes estables, límites explícitos, request IDs y errores remotamente sanitizados.

## 7. Seguridad y operación

- OAuth oficial, state aleatorio de uso único vinculado a usuario/workspace/proveedor, expiración corta, PKCE donde soportado, redirect exacto. Tokens nunca al browser ni logs. Roles y scopes mínimos.
- Tokens cifrados en reposo con cifrado autenticado y gestión de llaves fuera del repositorio; refresh bajo lock por conexión; desconexión revoca cuando sea posible y bloquea nuevos jobs.
- Medios privados por defecto. Descarga por proveedor mediante URL temporal con TTL suficiente para procesamiento y host bajo control. Para TikTok PULL_FROM_URL solo dominio/prefijo verificado; preferir FILE_UPLOAD si necesario. No almacenar URLs de upload con credenciales en logs.
- Verificar bytes y contenido con FFprobe aislado; límites de tiempo, CPU, RAM, disco, duración y tamaño; no interpolar valores en shell, no acceso a red del decoder. Notificar si un video excede el perfil; nunca recortar sin permiso.
- Validar firmas de webhook sobre cuerpo original, deduplicación por evento y no retroceder estados finales ante eventos tardíos. Polling con backoff/jitter y cuotas por usuario/app.
- Publicación inmediata por defecto; programación futura solo según política del proveedor y consentimiento vigente. TikTok consultar requisitos del flujo de export antes de implementar scheduling; nada de publicar sin control del creador.
- Idempotencia en la entrada, identidad por destino y reconciliación; no prometer exactly-once fuera de nuestro sistema.
- Métricas: latencia de cola/transferencia por red, tasa de éxito/partial/uncertain, cuota, renovación de tokens, bytes, almacenamiento. Alertar si aparecen jobs UNCERTAIN o vencidos.
- Backups cifrados, prueba de restore, eliminación solicitada del medio y datos conforme retención elegida; no borrar asset mientras hay jobs activos. Registro de auditoría sin payload sensible.

## 8. Decisiones diferidas

IA opcional para adaptar copy/hashtags, nunca publicar sin revisión. Cobro por workspace/cuotas, analytics real y calendario después de demostrar el flujo de publicación; panel de métricas de prototipo aprobado, con [contratos de analytics](ANALYTICS.md) y sin llamadas externas. No generar versiones musicales o videos automáticamente en la primera fase. No fijar SLA simultáneo: las tres redes reciben tareas en paralelo pero tienen procesamiento y moderación distintos.

## 9. Incremento implementado: demo conectada local

La [demo conectada](CONNECTED-DEMO.md) utiliza Next como gateway de mismo origen y clave privada con Nest, historial paginado y PostgreSQL opcional. No transfiere bytes del video ni habilita múltiples usuarios. Se mantiene el modo navegador por defecto; la topología privada local no es una autorización para publicar el servicio.

## Incremento de conexiones local

El [sandbox OAuth](OAUTH-SANDBOX.md) utiliza una migración transaccional y estado hash de uso único vinculado a la sesión, usuario, workspace y proveedor. Cada conexión de prueba tiene un registro separado con AES-GCM y clave montada solo en API. El contrato de URL no efectúa intercambios reales ni callback público: sigue pendiente el conector externo y el despliegue autenticado con TLS.

## Medios de demo local

Ver [medios privados](PRIVATE-MEDIA.md): Next transmite bytes por streaming a un adaptador local de almacenamiento; FFprobe se ejecuta en un servicio aparte sin red. El modo solo-local valida el archivo antes de crear nuevos resultados simulados. S3 y procesamiento productivo duradero se mantienen como arquitectura objetivo.

## Cola durable de simulación

La [cola local](QUEUE-DEMO.md) implementa lotes/jobs PostgreSQL, claim con SKIP LOCKED, lease y cercado de resultado, backoff acotado, eventos sanitizados y worker sin salida externa. Conserva la huella de aprobación, no snapshots productivos completos; el worker oficial y la conciliación remota siguen pendientes.

La [fundación durable de TikTok](TIKTOK-OAUTH-CONNECTOR.md) añade una migración separada con estados de una sola vez, credenciales cifradas y claims de refresh/revocación. El módulo expone un listener y una pantalla HTTPS opt-in, con bridge de ticket ligado a sesión (migración 006). El bootstrap HTTP de demo no lo monta; sigue sin publicación real.

## Límite compartido del ingreso HTTPS

El [gate de seguridad](PRODUCTION-HARDENING.md) añade cuotas persistentes por categoría e identidad HMAC, límite global, admisión acotada, y rechazo 429/503 antes de despachar. El workspace se toma de una sesión verificada; el peer TCP no depende de cabeceras reenviadas. La arquitectura sigue requiriendo protección de red/medición y acceso autorizado antes de un deploy público.
