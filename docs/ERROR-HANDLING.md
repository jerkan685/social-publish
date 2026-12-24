# Manejo de errores, recuperación y garantía de no duplicar

**Estado:** núcleo TypeScript y pruebas locales de referencia implementadas. PostgreSQL, OAuth, procesamiento de video, webhooks autenticados y llamadas a las APIs reales están pendientes. Este documento distingue lo validado en memoria del protocolo exigido a futuras integraciones.

## Principio fundamental

Tras iniciar una petición que puede crear una publicación, un error de transporte no equivale a un rechazo del proveedor. No reintentar por defecto un timeout, cierre de conexión, 5xx, respuesta corrupta ni caída de worker posterior al envío. Un 429 tampoco prueba por sí solo que un envío no ocurrió. La integración debe demostrar, según su contrato y etapa, que la operación no fue aceptada antes de devolver `definite_retry`. Si falta esa prueba, devolver `uncertain`. Reintentar una consulta de estado de solo lectura no equivale a iniciar otra publicación.

## Validación y contrato seguro

`packages/domain/src/errors.ts` exporta `DomainError` con `code` y mensaje fijo; `publication.ts` reexporta los tipos y errores. El servidor debe traducir esos códigos a respuestas estructuradas, no enviar stacks ni cuerpos HTTP de terceros. El endpoint local NestJS normaliza los fallos de entrada a INVALID_REQUEST y conserva el conflicto de idempotencia; la interfaz no recibe detalles crudos. Formato de respuesta previsto (envelope ya utilizado por la demo):

```json
{
  "error": {
    "code": "INVALID_REQUEST",
    "message": "Revisá los datos, destinos y consentimiento.",
    "requestId": "referencia-opaca-del-servidor"
  }
}
```

La interfaz puede traducir por código y presentar ayuda específica sin interpretar un texto remoto.

| Código de entrada | HTTP sugerido | Acción |
|---|---:|---|
| INVALID_MEDIA_REFERENCE | 400 | Revisar identificador y hash del asset aprobado. No prueba propiedad del video. |
| INVALID_DESTINATIONS / INVALID_DESTINATION / DUPLICATE_PLATFORM / UNSUPPORTED_MODE | 400 | Corregir plataformas, cuentas y modos; evitar destinos duplicados. |
| INVALID_CAPTION | 400 | Revisar caracteres y tamaño. El límite de cada red debe comprobarse además en preflight. |
| INVALID_CONSENT / PRIVACY_REQUIRED / INVALID_PRIVACY | 400 | Revisar aprobación, timestamp UTC y selección explícita de privacidad. No implica validación de autorización OAuth. |
| INVALID_IDEMPOTENCY_KEY | 400 | Generar key válida antes de enviar. |
| IDEMPOTENCY_CONFLICT | 409 | Mostrar que la key ya identifica otro payload. Nunca reusar para un post deliberadamente nuevo. |
| DESTINATION_NOT_FOUND / INVALID_TRANSITION / INVALID_REMOTE_RESULT / REMOTE_RECEIPT_MISMATCH / REMOTE_MODE_MISMATCH | 409 o 422 en operación interna; no exponer detalles de otra cuenta | Registrar conflicto interno, conservar estado existente, reconciliar si procede. |
| INVALID_CLOCK / INVALID_EXECUTION_OPTIONS | 500 (error de configuración interna) | No iniciar envío; corregir configuración. |

El adaptador HTTP demo añade códigos de límite/seguridad: `FORBIDDEN_HOST` (403), `UNSUPPORTED_MEDIA_TYPE` (415), `CONSENT_EXPIRED` (400), `PAYLOAD_TOO_LARGE` (413), `CAPACITY_EXCEEDED` (503). No se exponen cuerpos de proveedor; errores de formato, charset o encoding se clasifican antes de la simulación. Los códigos de entregas (`Delivery.errorCode`) son distintos de los errores de entrada. Un lote aceptado puede devolver éxito HTTP aun si el envío de una red resulta fallido o necesita acción. Consultar estados de cada destino.

### Guardrails locales, NO límites oficiales de plataformas

* Una a tres plataformas distintas; un destino por plataforma en este MVP.
* ID opaco sin espacios ni controles y de hasta 256 unidades UTF-16; key de idempotencia hasta 128.
* Caption Unicode bien formado, sin controles salvo saltos de línea/tab, hasta 32 KiB UTF-8; preservar el texto autorizado. La validación oficial de límites sobre caracteres, hashtags, formato/archivo y elegibilidad sigue pendiente por adaptador.
* SHA-256 hexadecimal minúsculo de 64 posiciones. En producción, comparar con el hash calculado del objeto cargado y validar propietario/tenant mediante la base, no confiar solo en el JSON.
* Consentimiento timestamp UTC ISO de fecha existente (Z, milisegundos opcionales); representación normalizada a ISO canónico. No prueba el acto de consentimiento ni verifica vigencia o identidad; en producción persistir server-side el usuario autenticado, copia de contenido y opciones aceptadas, permisos y hora verificable.
* Instagram/Facebook requieren direct en este alcance; TikTok puede ser draft o direct, siempre que la integración y cuenta sean elegibles. Privacy explícita solo para Direct Post TikTok; no se asume por defecto. El núcleo únicamente valida forma/presencia; el proveedor debe validar disponibilidad de opciones, auditoría y consentimiento antes de iniciar.
* Snapshot aprobado e identificadores inmutables; no cambiar caption, cuenta o media reutilizando una key. Cambio deliberado requiere nueva aprobación/key.

## Estados, errores y experiencia de usuario

`reason` contiene un mensaje local fijo. Adapter legacy puede emitir `reason` crudo, pero este nunca se copia al estado. Los códigos del adaptador pasan una allowlist por tipo de receipt; valores desconocidos se convierten en código genérico. Evitar registrar tokens, URLs firmadas, contenido privado, stack traces o bodies de proveedores. IDs remotos, cuando su estructura es válida, se conservan para reconciliar; los conectores deben garantizar que un ID no sea un secreto.

| Receipt/evento | Estado | Código de ejemplo | Recuperación segura |
|---|---|---|---|
| `submitted` + ID remoto válido | submitted | ninguno | Consultar estado/recibir webhook. No reenviar. |
| `published` + ID válido y modo direct | published | ninguno | Mostrar publicado; el adaptador debe haberlo corroborado. |
| `draft_ready` + ID válido y modo draft | draft_ready | ninguno | Mostrar pendiente de finalizar en TikTok; no equivale a post público. |
| `definite_retry`, rechazo verificado antes de aceptar | retry_wait | RATE_LIMIT / TEMPORARY_UNAVAILABLE / PROVIDER_RETRYABLE | Reintentar solo destino después de nextAttemptAt y si mantiene autorización. |
| `action_required` | action_required | AUTH_REQUIRED / PERMISSION_REQUIRED / ACCOUNT_REVIEW_REQUIRED / ACTION_REQUIRED | Mostrar acción concreta; no re-enviar desde estado bloqueado. |
| `failed`, rechazo inequívoco definitivo | failed | MEDIA_REJECTED / CAPTION_REJECTED / PROVIDER_REJECTED | Revisar contenido/permiso; nueva aprobación si cambia el payload. |
| Timeout local, rechazo JS ambiguo, respuesta ilegible | uncertain | PROVIDER_TIMEOUT / PROVIDER_OUTCOME_UNKNOWN / PROVIDER_INVALID_RECEIPT | Informar «no sabemos si se publicó». Reconciliar, nunca emitir otra solicitud de publicación automática. |
| Receipt contradice modo aprobado | uncertain | PROVIDER_MODE_MISMATCH | Mantener ID válido, investigar y consultar estado; no reportar éxito ni retry automático. |
| Receipt de rechazo incorpora ID remoto | uncertain | PROVIDER_INVALID_RECEIPT | Contradicción; conservar ID y resolver por consulta o soporte. |
| Retry-After inválido, negativo, fraccional o >24h | action_required | INVALID_RETRY_DELAY | No reintentar con fecha fabricada ni acortar cuota. |
| Presupuesto agotado | failed | RETRY_BUDGET_EXHAUSTED | Mostrar historial; no reactivar el lote automáticamente. |
| Adaptador no configurado | action_required | ADAPTER_UNAVAILABLE | Completar conexión/configuración; no registra intento remoto. |
| Fallo remoto confirmado por ID coincidente | failed | REMOTE_FAILED | Estado terminal con evidencia. |
| Cancelación previa al envío | cancelled | ninguno | Cancelar en cola elimina retry pendiente; no afirmar que revierte una publicación. |

Un timeout local solicita abortar la espera del adaptador vía AbortSignal, no prueba cancelación en el servidor remoto. Un resultado tardío no modifica el estado uncertain ni reactiva envío. Resolver mediante consulta/confirmación validada. Cancelar queda permitido únicamente en queued/retry_wait sin ID remoto; processing, submitted, uncertain y estados terminales no se cancelan en este núcleo.

La confirmación final debe tener el ID conocido y coincidir con el modo; si el mismo resultado terminal se recibe dos veces con el mismo ID, la segunda confirmación es inocua. Una confirmación terminal contradictoria se rechaza. Un ID arbitrario no resuelve un estado uncertain sin identificador conocido. En producción el origen del webhook/consulta y su tenant deben estar autenticados; este núcleo no los verifica.

### Reintentos y tiempos

Política inicial local: cinco intentos **totales** (inicial + cuatro reintentos). Backoff exponencial de 1, 2, 4, 8 segundos; respetar el mayor entre backoff y Retry-After válido (milisegundos, 0–24 horas). Si el próximo intento supera la política del proveedor o el consentimiento/cuenta cambió, bloquear en vez de reintentar. El reloj normal mide la espera desde que llegó el rechazo; los tests pueden inyectar reloj fijo. Timeout local de envío 30 segundos (configurable entre 1–120 s) con AbortSignal; no se configura como timeout de toda una transferencia real de video.

La producción requiere tiempos distintos por etapa: inicio remoto breve, chunks/transferencia larga según tamaño, finalización con presupuesto limitado y polling de solo lectura con jitter/límites. No confundir este contrato local con retries nativos de FFmpeg ni con expiración de URLs/containers. Los únicos reintentos automáticos implementados son para `definite_retry`, con espera y presupuesto. Estados uncertain/action_required/failed jamás se reenvían por runBatch.

### Lote y resultados parciales

`published_all` solo si todas las entregas confirmaron publicación. `completed_with_drafts` si todas están publicadas o tienen un borrador listo. `in_progress` mientras al menos una espera/está activa. `partial` si hay resultados favorables y otro destino terminal fallido/bloqueado/cancelado; el UI debe identificar también los estados uncertain y action_required de cada destino. `attention_required` si no hay éxito ni trabajo activo pero se necesita intervención. `cancelled` si todas fueron canceladas; de lo contrario `failed`. Nunca tratar un lote vacío como exitoso.

## Idempotencia y persistencia exigidas antes de publicar

Referencia en memoria: key de idempotencia por workspace, comparación de hash canónico (destinos ordenados, consentimiento ISO normalizado), snapshot inmutable y transición sin await hasta reclamar el envío. Dos workers concurrentes en el mismo proceso no reclaman la misma entrega; esto **no** es garantía entre procesos, reinicios ni máquinas.

Para producción:
1. Constraint UNIQUE(workspace_id, idempotency_key); en una transacción verificar payload_hash y crear lote/destinos/jobs. Mismo hash devuelve representación vigente; distinto hash provoca 409. Autorización/ownership debe verificarse antes de consultar, no confiar en workspaceId del cliente.
2. Claim mediante fila bloqueada/compare-and-swap atómico, lease y heartbeat. Persistir attempt ID y fase, comprobar fencing token al escribir. Una lease que expiró durante submission no autoriza recrear un objeto remoto.
3. Guardar cuanto antes IDs/etapas de sesión, contenedor, video o publish_id, separadas de tokens. Si cae el worker tras enviar pero antes de guardar respuesta: uncertain + reconciliación; no repetir el POST a ciegas.
4. Reconciliar de forma autorizada según contrato de proveedor. Si no hay lookup seguro/ID conocido, escalar a operador/usuario; no usar heurística por caption ni falsear resultado.
5. Aplicar eventos idempotentes por proveedor, tenant, cuenta y external ID tras validar autenticidad/fecha y proteger replay. Terminal y contradictorio => incidente de consistencia; no reemplazar resultado por una notificación tardía.
6. Guardar intentos, errores seguros, timestamps y métricas. Separar codes del texto traducido. No registrar access/refresh tokens, cookies, headers de autorización, URLs de subida ni caption original en logs. No exponer identificadores internos de otros tenants. Retención/borrado auditados.
7. La interfaz no puede modificar Delivery retornado por referencia ni manipular el reloj, timeout, número de intentos, clasificación de receipt o IDs remotos. En memoria solo se usa desde código servidor confiable; el objeto mutable de estado no es un límite de seguridad ni un ORM.

## Pruebas y evidencia reproducible

Ejecutar desde la raíz con Node 24:

```bash
npm test
npm run demo
```

- Baseline original de Fase 0: **20/20**.
- Auditoría de reproducción antes de cambiar el núcleo: 14 casos nuevos rojos (20 verdes / 14 rojos). Incluían JSON malformado, validación de caption/consentimiento/key, mutación de la aprobación, receipt inválido, Retry-After no finito, exposición de datos crudos, reloj inválido, actualización remota irregular, duplicados y lote vacío.
- Suite tras cambios: **49/49** tests de dominio, 29 nuevos adversariales. Los 14 casos rojos originales pasan. Incluye 15 tests adicionales sobre timeout/late response, dependencia colgada, ausencia de adaptador, opciones, allowlist, receipt contradictorio, ID remoto con estado obsoleto, cancelación concurrente, Retry-After, cambio de hash/cuenta, array disperso, incompatibilidad de privacidad, reconciliación desconocida y fallo remoto.
- Demo reproduce dos publicaciones directas simuladas y un borrador TikTok simulado. Ninguna credencial ni llamada real de redes.
- TypeScript strict verificado con el compilador local del API: `tsc --noEmit --strict --target es2024 --module nodenext --allowImportingTsExtensions` y tipos Node para los fuentes/pruebas de `packages/domain`.

La siguiente fase necesita pruebas de integraciones reales: PostgreSQL con dos procesos y restart/lease, almacenamiento/chunks, OAuth renovación/revocación, validación de MIME y media, mocks contractuales de API oficial y webhook firmado, escenarios 401/403/429/5xx/timeout por etapa, y pruebas con cuentas de prueba autorizadas y contenido propio. No afirmar resistencia multi-worker distribuida ni publicación real antes de estas verificaciones.
