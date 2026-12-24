# Roadmap: del núcleo al MVP publicable

> Roadmap original de fase 0. Ver [plan maestro actualizado](MASTER-PLAN.md) y [estado de implementación](IMPLEMENTATION-STATUS.md) para distinguir entregado y pendiente.

## Fase 0 — base (entregada)

- Repositorio privado, arquitectura, decisiones y fuentes oficiales.
- Núcleo TypeScript ejecutable, contratos de adaptadores, idempotencia del request, fan-out independiente, estados, reintentos limitados, bloqueo de reenvíos ambiguos y simulación local.
- 20 casos automatizados de dominio. No equivale a prueba de red, DB o navegador.

## Fase 1 — infraestructura y cuentas

- Crear monorepo NestJS/Next.js con lockfile y lint/typecheck.
- PostgreSQL y migraciones, membresías y autorización multi-tenant; aislamiento de secretos.
- Cola transaccional y workers con lease/fencing, recovery y deduplicación de eventos.
- Compose para desarrollo, MinIO, healthchecks, backup/restore y documentación .env.example.

Aceptación: levantamiento desde checkout limpio, integración con Postgres real, dos workspaces no pueden accederse, crash/restart conserva estados, doble clic y trabajos concurrentes no duplican delivery.

## Fase 2 — medios y compositor

- Upload directo con progreso, FFprobe, transcode por perfil cuando corresponda y almacenamiento de variantes.
- Dashboard con conexión de cuentas, preview, copy común y ajustes por plataforma.
- Preflight, consentimiento auditado e historial por destino.
- Vistas móviles y accesibilidad, manejo de desconexión y reintentos.

Aceptación: 1 video subido 1 vez, 3 destinos, captions independientes, upload cancelado y archivo inválido se limpian, ningún envío automático desde el preview.

## Fase 3 — Meta real

- Instagram OAuth y Facebook Page Login, scopes, refresh/revoke y cuentas autorizadas.
- Conectores con fases de upload/publish y reconciliación; pruebas contractuales con fixtures sanitizados.
- Test con media propia y cuentas de prueba; validar publicación en cada una.

Aceptación: ID remoto confirmado y permalink cuando proveedor lo permita; fallo de Facebook no reenvía Instagram; timeout posterior a aceptación exige reconciliar.

## Fase 4 — TikTok

- Revisar elegibilidad de producto, registrar app y solicitar acceso a Content Posting API.
- Draft upload o export manual si no hay autorización; Direct Post solo con auditoría, privacidad y UX requeridos.
- Creator Info, privacidad manual, disclosures, consent, polling/webhooks y auditoría.

Aceptación: draft no se confunde con post público; cuenta sin aprobación no puede activar direct público; cambio de opciones fuerza reconfirmación; video excedido bloquea antes de enviar.

## Fase 5 — hardening, despliegue y beta

- Test de carga con colas y videos de prueba, limites por tenant, backpressure, logs y alertas.
- Pruebas de seguridad (IDOR, SSRF, CSRF OAuth, webhook replay, token leakage, media processing sandbox).
- UX del histórico y resolución de errores; deploy controlado, guía de onboarding y privacidad.
- Calendario de contenidos si permitido por cada plataforma. Analítica real de publicaciones tras autorización de lectura y publicación confirmada; la interfaz ya forma parte del prototipo (ver [métricas](ANALYTICS.md)). IA asistida en una fase posterior.

## Política de pruebas

Ejecutar localmente al comienzo; GitHub Actions QA autorizado el 24/12/2026; ejecutar sólo pruebas con permisos de lectura. No publicar en redes reales durante tests unitarios. Utilizar mocks deterministas, entorno PostgreSQL efímero y cuentas de sandbox autorizadas. Informar por separado casos simulados, integración, revisión API y validación real. PRs pequeños y con criterios de aceptación.

### Casos críticos adicionales al núcleo
| Caso | Esperado |
| --- | --- |
| 2 clientes presionan Publicar a la vez | Un lote dado el mismo key; conflicto si cambia payload |
| Retry de worker tras enviar y perder respuesta | UNCERTAIN; reconciliación; no nueva publicación |
| Worker muere con lease vigente | Bloqueo de publicación duplicada hasta verificar estado |
| Token vencido/rotado | Refresh serializado o reautorización |
| Evento repetido/tardío | Dedupe, estado final no retrocede |
| 429 en una red | Reintento seguro respetando cuota, otras redes continúan |
| Video fuera de políticas del destino | Preflight explícito; no publicación engañosa |
| Usuario modifica caption o privacidad tras confirmar | Requiere nueva versión y consentimiento |
| Usuario ajeno accede asset/target | Denegado sin filtrar información |
| Archivo corrupto, gigantesco o codec no compatible | Rechazo controlado; sin bloqueo HTTP ni agotamiento |
| TikTok sin auditoría | No promete publicación pública; draft/manual elegible |
| Revocar conexión mientras job pendiente | Bloquear nuevo envío; no deshacer efecto remoto ya confirmado |
