# Seguridad de SocialPublish — controles actuales y gates del MVP

Fecha: 24/12/2026. El repositorio es público. El código puede consultarse, pero la escritura está limitada a propietarios/colaboradores autorizados. El sistema actual sólo simula publicaciones de forma local: **no es un backend autorizado para Internet ni un MVP de producción**.

## Threat model

Actores: usuario legítimo, usuario de otra organización, cliente malicioso, página externa, atacante con enlace caducado y eventos repetidos/falsificados, contribuidor externo de PR, dependencia comprometida, proveedor remoto temporalmente fallido. Activos: sesiones y credenciales, tokens OAuth por plataforma, videos, textos, selección de cuenta, permisos, historial, IDs de proveedor y registros de auditoría.

| Riesgo | Control actual o requerido | Verificación |
| --- | --- | --- |
| Exposición de API local a origen desconocido / rebinding | **Actual:** bind loopback, validación Host local, rechazo Origin/cross-site, JSON UTF-8 sin compresión, límite 32 KiB, no-store, error sanitizado | 39 pruebas HTTP de la demo; no afirmar protección de API pública |
| Credencial accidental en Git | **Actual:** preflight de fuentes para claves reconocibles y archivos sensibles; no imprime valores. Repo ignora .env y binarios generados. | Unitarios del scanner y preflight. Es guard básico por patrones, no escaneo exhaustivo ni historial completo |
| Dependencias y CI público | **Actual:** actions fijadas a SHA, contents:read, credenciales checkout no persistidas, sin secretos, publicación, deploy ni pull_request_target. npm audit de dependencias productivas (alta/crítica) | QA Actions y revisión de dependencias; auditoría del registro no equivale a seguridad absoluta |
| Secuestro de autorización/login | **Gate:** OAuth oficial por plataforma; state opaco, único, con expiración y ligado a sesión/workspace; PKCE cuando soportado, redirect HTTPS exacto y allowlist | callbacks repetidos, state inválido/caducado, origen/proveedor equivocado, autorización cancelada |
| Robo de tokens | **Gate:** secreto servidor, cifrado autenticado en reposo, llaves fuera de DB con versión/rotación; no enviar tokens al browser, separar scopes y cuentas; refresh serializado y revocación | no tokens en DTO/red/logs; concurrent refresh, expiración, desconexión |
| IDOR / acceso a otro tenant | **Gate:** sesión autenticada, membership/RBAC, checks ownership en API/worker y FKs compuestas/RLS como defensa adicional | acceso horizontal/media/ID publicación de otro tenant, cambio de rol concurrente, idempotencia aislada |
| CSRF/XSS y sesión | **Actual:** cabeceras anti-iframe en API/web (CSP frame-ancestors y X-Frame-Options), no-referrer, nosniff y cámara/micrófono/geolocalización deshabilitados; recursos locales y blobs en la demo. **Gate:** cookies HttpOnly/Secure/SameSite, CSRF adecuado, CSP con nonces para scripts, headers/HSTS bajo HTTPS; validar inputs, no HTML raw/copy ejecutable; CORS explícito, rate limits y límites de sesión | browser con HTML malicioso, cross-origin, sesión expirada, abuso y cookie flags |
| Upload malicioso / SSRF / gasto | **Gate:** almacenamiento privado, claves asignadas por backend, URL firmada temporal y ligada a tenant, sin URLs externas arbitrarias; validar hash/bytes/MIME/codec; FFmpeg aislado sin red y límites de CPU/RAM/disco/tiempo, retención | URL de otro tenant, archivo corrupto/mime falso, tamaño excedido, cancelación, timeout, operación de decoder |
| Publicación duplicada o no consentida | **Actual:** snapshot y estados de demo, key idempotente, timeout incierto, persistencia demo opcional con bloqueo y dedupe DB; **Gate:** consentimiento servidor, conexión y permisos vigentes, DB transaccional, lease/fencing, persistir etapa/ID, reconciliación no ciega | tests dominio y UI; integración real con dos procesos, restart, 429/timeout tras aceptación |
| Webhook falso o repetido | **Gate:** verificar firma sobre bytes originales según proveedor, timestamp/nonce, dedupe y asociación por tenant/cuenta/ID; no retroceder estado terminal | firmas inválidas, replay, evento duplicado/tardío, ID ajeno |
| Exposición de errores/logs | **Actual:** códigos y mensajes fijos; **Gate:** redacción sistemática de OAuth, URL firmada, caption, metadata privada; correlación opaca y logs con retención | fixtures con secretos sintéticos, error remoto y parser; auditoría de logs |
| Exposición pública del repo | **Gate de operación:** sólo propietarios/colaboradores directos escriben; evaluar protección de main antes de beta, exigir QA exitoso y prevenir force-push/borrado. No añadir automatización que cambie permisos sin autorización del propietario | revisar colaboradores y reglas de rama, commits limpios y no secretos |

## Política operativa

- Los tokens reales no se guardan en .env versionado, localStorage, screenshots, logs, comentarios ni fixtures. Se usan servicios de secretos y un entorno autorizado. Los datos de prueba son sintéticos.
- Si se detecta una credencial expuesta, detener su uso, revocar/rotar con el proveedor y evaluar impacto; borrar de la última versión no elimina el historial de Git.
- No ejecutar código de proveedores no revisado ni automatizar navegadores para publicar. Meta y TikTok se conectan por API oficial separada; restricciones de TikTok y consentimientos se revalidan.
- CI nunca usa cuentas reales, tokens de redes, deploy ni publicación, incluso en contribuciones externas. Acciones fijadas por SHA y permisos mínimos; revisar cualquier cambio del workflow.
- Configuración nativa inicial activada: grafo de dependencias, alertas Dependabot/malware, reporte privado, Secret Protection + Push protection y CodeQL por defecto (primer scan pendiente). Ver [evidencia QA de seguridad](QA-SECURITY-RESULTS.md). Las herramientas detectan patrones/vulnerabilidades conocidas, no sustituyen revisión humana, threat modeling y pruebas de integración.

## Cierre del MVP

Cada control marcado Gate exige pruebas unitarias, integración con DB/servicios propios y E2E; pruebas reales de redes sólo con cuentas elegibles autorizadas. Un test local verde no certifica una garantía aún no implementada. No anunciar cumplimiento de seguridad productiva antes del [gate del MVP](ONBOARDING-MVP-GATE.md).

Referencias de cabeceras: [Next.js headers](https://nextjs.org/docs/app/api-reference/config/next-config-js/headers). La CSP de la SPA estática actual limita framing/recursos, pero no define script-src con nonce: esa defensa completa se prueba al integrar autenticación/despliegue.

## Gateway local conectado

El modo opcional [demo conectada](CONNECTED-DEMO.md) conserva el aislamiento local, valida origen/autoridad antes de permitir la API desde Next, utiliza una clave privada montada y no sigue redirecciones ni acepta hosts arbitrarios. El backend no publica puertos; el frontend no accede a la red de PostgreSQL. El modo es monoworkspace y no es seguro para despliegue público sin autenticación y autorización.

El modo [auth demo](AUTH-DEMO.md) agrega sesiones opacas revocables, scrypt, límites locales y comprobación del workspace en cada operación. Sigue siendo una simulación local, no un despliegue con seguridad productiva.

La [demo OAuth](OAUTH-SANDBOX.md) valida estado ligado a sesión, proveedor y workspace, consumo atómico, cifrado autenticado de credenciales sintéticas y ausencia de tokens en JSON. Los secretos del sandbox no reemplazan gestión de tokens de producción.

[Medios privados](PRIVATE-MEDIA.md) aporta límite de bytes, hash comprobado, FFprobe sin red en Docker y permisos del volumen. La metadata no equivale a escaneo antimalware/decodificación integral; el worker y almacenamiento de producción necesitan mayor separación y verificación.

La [cola de prueba](QUEUE-DEMO.md) protege replays por workspace, lease vencido bloquea reenvío, los eventos no registran secretos, y el worker verifica el objeto privado y consentimiento antes de simular. Un resultado real requiere reconciliación externa y autorización productiva.
