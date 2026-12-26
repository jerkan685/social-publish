# Estado de implementación actual

**Fase de prototipo local** — no producción.

| Componente | Implementado | Pendiente |
| --- | --- | --- |
| Dominio | Validación, estados por destino, idempotencia, snapshot, timeout, errores seguros y recuperación de resultados inciertos | Persistencia, leases y reconciliación remota |
| Web | Next.js, compositor, selección/preview local, cuentas ficticias y flujo de confirmación/simulación, historial de backend y cuentas locales opcionales | Autenticación productiva, API productiva, storage y conectores |
| API | NestJS de simulación, health, crear y consultar lotes ficticios, validación, idempotencia, PostgreSQL opcional y errores normalizados | Auth productiva, RLS, modelo PostgreSQL/worker productivo, subida, OAuth, adaptadores |
| Métricas | Dashboard por publicación: estados de historial local y ejemplo ficticio opt-in, filtros y lecturas acumuladas | Lecturas de proveedor, permisos separados, snapshots persistentes y worker de analytics |
| Seguridad | No credenciales ni llamadas sociales; API local y gateway privado opcional, límites JSON, no CORS; consentimientos y códigos seguros | Pruebas sobre DB/auth real, firmas webhooks, cifrado de credentials, validación de archivos en worker |

## Límites importantes

- La interfaz y la API ejecutan simulaciones separadas en el modo predeterminado; la [demo conectada](CONNECTED-DEMO.md) integra ambas mediante gateway local, con [auth local opcional](AUTH-DEMO.md), un workspace por cuenta.
- El API predeterminado usa datos in-memory. El modo PostgreSQL de demo validó resultados/idempotencia tras reiniciar procesos y DB, sin efectos externos; no demuestra tolerancia a fallos de un worker distribuido ni persistencia productiva.
- Un identificador SIMULATED- o estado mostrado en la demo no representa un post remoto.
- No se ha creado una app de Meta/TikTok ni solicitado revisión; no se han vinculado cuentas.
- Ningún script de test publica contenido ni usa tokens de proveedores.

## Reproducción

Consultar README y comandos de cada aplicación. Resultados de QA anteriores a esta fase (20 pruebas) son evidencia histórica; los resultados de esta entrega están en el PR correspondiente. Las tablas en plan maestro y QA son metas/requisitos cuando no hay un test explícitamente ejecutado.

El [sandbox OAuth](OAUTH-SANDBOX.md) implementa consentimiento por proveedor, scopes requeridos, expiración/replay seguro, credencial de prueba cifrada y desconexión aislada. Real OAuth, cuentas elegibles, App Review y publicación externa siguen pendientes.

[Medios privados](PRIVATE-MEDIA.md) incorpora transferencia real local, validación FFprobe en servicio Docker sin red, almacenamiento efímero y borrado por workspace. S3 y cola/worker de publicación productivos siguen pendientes.

[Cola local durable de simulación](QUEUE-DEMO.md): worker separado, lotes/jobs/eventos PostgreSQL, leases cercados, reintentos acotados y resultado incierto protegido. No hay worker de publicación externa ni conectores productivos aún.

## Incremento de hardening

La [protección del ingreso HTTPS](PRODUCTION-HARDENING.md) agrega cuotas PostgreSQL compartidas por peer TCP, categoría y workspace autenticado para envíos. El modo de prueba privada permanece separado de producción pública. No se han realizado conexiones ni publicaciones reales.

- [Seguridad de cuentas opt-in](ACCOUNT-SECURITY.md): verificación y recuperación con PostgreSQL, outbox cifrado y relay configurable; entrega real y registro público pendientes.
- [Renovación OAuth autónoma](OAUTH-RENEWAL.md): Instagram/TikTok bajo revisión y lease; Facebook requiere reconexión evitando inventar refresh. Sin credenciales/test de proveedor real.
