# SocialPublish QA — matriz trazable y pruebas de aceptación

Fecha: 24/12/2026. Referencias: [plan maestro y requisitos](MASTER-PLAN.md), [arquitectura](ARCHITECTURE.md), [APIs y límites](PLATFORM-APIS.md). Esta matriz distingue la prueba existente de la aceptación planificada; no es un reporte de pruebas reales en Meta/TikTok.

## Evidencia, niveles y criterios

- **EJECUTADO / REF:** test del núcleo de referencia (in-memory, publishers falsos) observado pasar al revisar la base. El resultado no sustituye integración, OAuth, DB o provider tests.
- **PLAN / U:** unitario determinista o property/fuzz test por incorporar.
- **PLAN / I:** integración local real (PostgreSQL/S3/FFmpeg, mock HTTP oficial, no conexión a redes sociales reales).
- **PLAN / E2E:** browser y app real, entorno local con proveedores simulados.
- **PLAN / LIVE:** prueba con cuenta/sandbox autorizado, credenciales propias/media con derechos, requisitos y review verificados. Solo bajo consentimiento explícito de ejecución. Los tests LIVE no se ejecutan en GitHub Actions ni publican en producción desde este plan; las suites locales simuladas pueden correr en el workflow QA autorizado.
- **PLAN / OPS:** seguridad, carga, backup/recovery y medición controlada antes de beta.

P0: riesgo fuga/duplicación/envío no autorizado/pérdida datos o publicación engañosa; bloquea release. P1: funcionalidad principal/recuperación o UX crítica; bloquea funcionalidad afectada. P2: mejora diferida. Todo caso no ejecutado está pendiente por diseño, no fallado.

### Evidencia de esta entrega

Consultar [QA-RESULTS.md](QA-RESULTS.md) para las suites actuales del dominio, API y frontend; las cifras de la siguiente subsección son históricas.

### Baseline efectivamente observado

Ejecuté desde raíz del checkout base: `npm test`, Node.js 24.24.0, el 24/12/2026: **20 ejecutados, 20 PASS, 0 FAIL, 0 SKIP**; archivo `packages/domain/test/publication.test.ts`. Sin DB, cuenta ni red externa. El código puede ampliarse en la rama posterior; el responsable de cada PR deberá reconfirmar la suite y añadir casos nuevos a su resultado, sin sobrescribir esta evidencia histórica.

| ID | Req. | Prueba exacta (test name) | Aserción relevante |
| --- | --- | --- | --- |
| REF-01 | FND-01,QUE-01 | same key and same body deduplicates | mismo lote |
| REF-02 | QUE-01 | destination order does not change fingerprint | reordenar no cambia identidad |
| REF-03 | QUE-01 | changed caption conflicts with key | payload modificado falla |
| REF-04 | AUTH-02,QUE-01 | tenant idempotency keys are isolated | keys no colisionan entre tenants |
| REF-05 | QUE-01 | reject empty key | rechaza clave vacía |
| REF-06 | UI-02,QUE-01 | reject duplicate network | rechaza red duplicada en referencia |
| REF-07 | MED-01 | reject invalid hash | hash malformado rechazado |
| REF-08 | TT-03 | reject missing explicit TikTok privacy | direct requiere elección |
| REF-09 | TT-02,UI-04 | draft is not a successful public publication | aggregate completed_with_drafts |
| REF-10 | QUE-03 | failure is isolated by network | siblings continúan, parcial |
| REF-11 | QUE-03,ERR-01 | unknown provider result is not retried | 3 llamadas totales, attention_required |
| REF-12 | QUE-03 | definitively rejected quota retry respects delay and retries only affected network | respeta 5s; sibling 1 intento |
| REF-13 | QUE-03 | retry budget terminates | límite 5 por destino |
| REF-14 | QUE-02 | concurrent duplicate workers submit only once in reference store | 3 llamadas (una por destino), no DB real |
| REF-15 | QUE-04,UI-04 | remote acceptance does not mean published | submitted hasta confirmación; ID incorrecto bloqueado |
| REF-16 | TT-02 | TikTok draft cannot be marked publicly published | rechazo estado/mode mismatch |
| REF-17 | UI-04 | cancel before remote submit | cancelado, no submit |
| REF-18 | UI-04 | cannot cancel already submitted job | acción bloqueada |
| REF-19 | QUE-03,ERR-01 | missing provider identifier becomes uncertain | no éxito ficticio |
| REF-20 | UI-03 | destination consent snapshot is isolated from input changes | cambio de input no cambia snapshot |

## Fixtures y procedimiento

- Un usuario owner/editor del workspace A, viewer A, outsider B: IDs sintéticos, conexión/asset por tenant, misma key repetida intencionalmente.
- Videos propios/sintéticos, no media personal: vertical MP4 H.264/AAC de 5 s, landscape, silencioso, duración cap−1/cap+1, tamaño max−1/max+1, extensión falsa, corrupto, hash incorrecto, metadata maliciosa de prueba inocua. Proveedores de prueba con fake clock y contadores por operation + target ID. Nada de secrets de cuenta real.
- HTTP provider fixture endpoints no modifican redes externas; responden accepted, duplicate, published, draft, pending, rejected, throttled, malformed/timeouts; script de efecto "remoto aceptado" puede perder respuesta para reproducir ventana crítica.
- PostgreSQL efímero y storage local; migración desde cero y desde DB de versión anterior. Reset únicamente recursos destinados a pruebas. Controlar crash, clocks y barriers; no usar `sleep` arbitrario para casos race.
- Browser a 320/390/768/1024/1440 px, zoom 200%, teclado, reducción movimiento, offline/throttle. Captura de screenshot sanitizada; no pruebas reales sin cuenta aprobada.
- Cada ejecución conserva ID, commit, comando, entorno, fecha UTC, test level, precondiciones, acciones, esperado/actual, PASS/FAIL/SKIP y referencia del archivo/log saneado. Una regresión precisa fixture reproducible y control positivo.

## Casos pendientes — plataforma, infraestructura y auth

**Todos los casos PX/AX/QX/MX/UX/IG/FB/TT/EX/OX/FUT de las siguientes tablas son PLAN; no se han contado como ejecutados.**

| ID | Req./prioridad · nivel | Precondición y acción | Resultado exigido |
| --- | --- | --- | --- |
| PX-01 | INF-01,P0 · I | Checkout limpio con Node24 y lockfiles; instalar, lint, typecheck y build por workspace. | Scripts documentados reproducibles, dependencias fijadas, sin secrets. |
| PX-02 | INF-02,P0 · I | Compose local nuevo; health/readiness con DB/storage listos y no listos. | Estado real, fail fast cuando env falta, arranque recuperable. |
| PX-03 | INF-03,P0 · I | DB vacía; migrar, seed sintético; migrar segunda vez; verificar constraints. | Migraciones idempotentes o aplicadas una vez, esquema correcto. |
| PX-04 | INF-03,P0 · I | Dataset de versión previa; upgrade en clone, interrumpir migration controlada. | Datos/constraints conservados; forward-fix/rollback demostrado sin borrar producción. |
| PX-05 | INF-02,P0 · I | Crear lote; restart API/worker/DB controlado. | Datos y estados sobreviven; sin publicación duplicada al volver. |
| AX-01 | AUTH-01,P0 · I | Usuario no autenticado solicita listar/modificar cuentas y video. | 401 saneado, ningún recurso. |
| AX-02 | AUTH-01,P0 · I | Owner, admin, editor, viewer ejecutan lectura/publicación/gestión de conexiones según matriz aprobada. | Backend permite solo capacidades definidas, no basta UI oculta. |
| AX-03 | AUTH-02,P0 · I | Usuario A solicita publication_id, connection_id y media_id existentes de B. | Recurso no expuesto ni modificado aunque UUID válido. |
| AX-04 | AUTH-02,P0 · I | Forzar workspace_id B en body/query siendo A. | No tenant switch implícito ni datos cruzados. |
| AX-05 | AUTH-02,P0 · I | Crear target A con connection/media B por DB/API. | FK/validador y worker bloquean, sin llamadas remotas. |
| AX-06 | AUTH-03,P0 · I | OAuth state legítimo, callback con cuenta y provider correctos. | State single-use, connection propia, token server-side. |
| AX-07 | AUTH-03,P0 · I | State inventado/reutilizado/expirado; callback forjado. | Rechazo antes de exchange; ningún token/log secreto. |
| AX-08 | AUTH-03,P0 · I | State válido pero actor/tenant/provider/redirect distinto o membership revocada. | No vinculación de cuenta, error saneado. |
| AX-09 | AUTH-03,P0 · I | PKCE inválido (donde soportado), error consent denied / scopes insuficientes. | No conexión utilizable; reconectar con motivo específico. |
| AX-10 | AUTH-04,P0 · I | 10 jobs detectan token próximo a vencer simultáneamente. | Un refresh efectivo por versión; renovación compartida, sin sobrescribir nueva. |
| AX-11 | AUTH-04,P0 · I | Provider devuelve revoked/invalid_grant durante refresh. | Acción requerida; pausa nuevos envíos, no loop. |
| AX-12 | AUTH-04,P0 · I | Revocar conexión antes de submit y durante submit en test server. | Antes: bloquea; en vuelo: reconcile efecto posible, no resend. |
| AX-13 | AUTH-04,SEC-01,P0 · OPS | Inspeccionar DB dump local, logs, HTTP UI, trace fixture con token falso marcado. | Token cifrado en reposo; 0 credenciales/codes/URLs firmadas en logs/respuestas. |
| AX-14 | AUTH-01,SEC-01,P0 · E2E | Sesión expiró/logout, usar API/browser histórico. | No acceso a datos nuevos; petición sensible requiere autenticar. |
| AX-15 | AUTH-04,OPS-01,P0 · I | Rotación key version y lectura durante transición; key equivocada. | Desencriptado autorizado con versión correcta; falla safe sin publicar, sin plaintext. |

## Casos pendientes — durable queue, estados e idempotencia

| ID | Req./prioridad · nivel | Precondición y acción | Resultado exigido |
| --- | --- | --- | --- |
| QX-01 | QUE-01,P0 · I | 100 POST simultáneos misma key y snapshot dentro de A. | Un lote y N targets, misma respuesta lógica, unique DB. |
| QX-02 | QUE-01,P0 · I | Misma key y body con distinto caption/privacidad/hash. | 409 estable, 0 nuevos jobs. |
| QX-03 | QUE-01,P0 · I | Simular crash tras guardar publicación, antes de targets/jobs. | Atomic rollback o commit completo, sin registros parciales. |
| QX-04 | QUE-01,P0 · I | Dos tenants comparten key; IDs separados. | Lotes separados e aislamiento consulta. |
| QX-05 | QUE-02,P0 · I | Dos workers compiten por due job mediante barrier. | Un lease/fence vigente, una llamada a step. |
| QX-06 | QUE-02,P0 · I | Worker muere antes de llamada externa (reserva durable). | Lease recovery procesa fase segura una vez. |
| QX-07 | QUE-02,QUE-03,P0 · I | Proveedor acepta publish, respuesta se pierde; kill worker antes de receipt persist. | UNCERTAIN/reconcile; cero nuevo publish de ese target. |
| QX-08 | QUE-02,P0 · I | Lease expira mientras worker antiguo está enviando; segundo worker intenta adquirir. | Bloqueo de nueva llamada irreversible; late receipt fenced. |
| QX-09 | QUE-03,P0 · I | Retry rechazado inequívoco; fake clock antes/justo en due. | 0 llamadas antes, 1 después y contador por destino. |
| QX-10 | QUE-03,ERR-01,P0 · U | Retry-After inválido, enorme, negativo, no finito o HTTP date pasada. | Política fallback/bound explícita; no job infinito ni busy loop. |
| QX-11 | QUE-03,P0 · I | Varias redes con un éxito, otro retry y otro borrador. | Aggregate derivado correcto y siblings no reenvían. |
| QX-12 | QUE-03,P0 · I | Timeout durante fase explícitamente idempotente; repetir con misma identidad. | Retry seguro y stage no salta pasos; un efecto. |
| QX-13 | QUE-03,P0 · I | Cancelar queued/retry_wait; race cancel vs lease. | Estado atómico; si empezó efecto, no falsa cancelación. |
| QX-14 | QUE-04,P0 · I | Evento webhook repetido, mismo provider_event_id. | Una transición/entrada efectiva, no re-publish. |
| QX-15 | QUE-04,P0 · I | Eventos out-of-order luego de PUBLISHED o DRAFT_READY. | Estado final no se degrada por evento anterior. |
| QX-16 | QUE-04,P0 · I | Firma incorrecta, raw body adulterado, replay/otro tenant. | Rechazo no efecto, sin información privada. |
| QX-17 | QUE-04,P0 · I | Status poll devuelve remote_id de otro target/no match. | No marcar éxito; investigar y no publicar otra vez. |
| QX-18 | QUE-03,P1 · I | Retry 429/5xx controlado con presupuesto agotado. | Stop/requiere atención según contrato; no saturar cuota. |
| QX-19 | QUE-03,P0 · I | Cambiar consent/scope entre preflight y submit. | Revalidar o pausar hasta reconfirmación, snapshot no alterado. |
| QX-20 | QUE-04,P1 · E2E | Recarga navegador durante submitted y pierde SSE. | Polling recupera estado durable; no POST nuevo. |

## Casos pendientes — medios

| ID | Req./prioridad · nivel | Precondición y acción | Resultado exigido |
| --- | --- | --- | --- |
| MX-01 | MED-01,P0 · I | Video válido, PUT grant y complete con hash calculado. | Objeto privado, hash/tamaño coincide; asset ready solo tras validación. |
| MX-02 | MED-01,P0 · I | Grant expirado, ruta/key alterados o multipart no permitido. | Rechazo; ningún objeto fuera de scope. |
| MX-03 | MED-01,P0 · I | Subida abortada al 50%; completar/leer. | No READY; limpieza/reintento seguro, no publicar. |
| MX-04 | MED-01,P0 · I | Hash distinto del anunciado, bytes incompletos o objeto no existe. | Marcar inválido; no procesar ni enviar. |
| MX-05 | MED-01,MED-02,P0 · I | Tamaño max−1/max/+1 byte (límite producto configurado). | Acepta límite válido; rechaza mayor antes de transcode. |
| MX-06 | MED-02,P0 · I | Extensión .mp4 con datos no video/truncado. | FFprobe falla controlado; UI clear error. |
| MX-07 | MED-02,P0 · I | Contenedor válido con codec/resolución/duración incompatible (cap±1). | Preflight falla por destino, no enviar accidentalmente. |
| MX-08 | MED-02,SEC-01,P0 · OPS | Fixture benigno de timeout/decoder lento, max CPU/RAM/disk tiempo. | Proceso limitado/terminado, cleanup y API disponible. |
| MX-09 | MED-03,P1 · I | Landscape/source menor a 1080x1920; seleccionar destino con incompatibilidad. | No crop/upscale silencioso; propone adaptación aprobada. |
| MX-10 | MED-03,P1 · I | Mismo hash/profile ya preparado. | Reutiliza rendition según tenant, no original modificado ni cruces. |
| MX-11 | MED-04,P0 · I | Job en progreso y solicitud de delete asset. | Protege activo, informa dependencia; cleanup post terminal. |
| MX-12 | MED-04,AUTH-02,P0 · I | Leer URL sin grant, grant de otro usuario/objeto. | Acceso denegado; objeto no publicado/filtrado. |
| MX-13 | MED-02,SEC-01,P0 · OPS | Payload de metadata/path con caracteres de shell y URL remota no autorizada. | Sin shell interpolation/red no autorizada; no SSRF. |
| MX-14 | MED-04,OPS-01,P1 · I | Huérfanos/expirados y un asset activo; ejecutar cleanup. | Solo temporales huérfanos según policy, métricas y audit. |

## Casos pendientes — interfaz y flujo end-to-end

| ID | Req./prioridad · nivel | Precondición y acción | Resultado exigido |
| --- | --- | --- | --- |
| UX-01 | UI-01,P1 · E2E | Abrir dashboard nuevo sin conexiones/media/publicaciones. | Empty state y CTA comprensibles, no KPIs inventados. |
| UX-02 | UI-02,P0 · E2E | Seleccionar video local y previsualizar, navegar atrás. | Preview sin llamadas de publish; archivo correcto; draft no enviado. |
| UX-03 | UI-02,P1 · E2E | Reemplazar video dos veces y cerrar compositor. | Object URL revocadas, no stale preview/memory leak. |
| UX-04 | UI-02,P0 · E2E | Elegir IG/FB/TT, editar copy de FB, deseleccionar una red. | Captions independientes, selección exacta en review. |
| UX-05 | UI-02,P0 · E2E | Sin video, sin destino, archivo inválido o cuenta desconectada. | CTA bloqueado con mensaje de campo; ni POST publish. |
| UX-06 | UI-03,P0 · E2E | Revisar y cancelar/volver antes de confirmar. | 0 envíos. |
| UX-07 | UI-03,P0 · E2E | Revisar, cambiar captions/privacidad/video, intentar enviar con aprobación anterior. | Pide nuevo consentimiento; payload aprobado exacto. |
| UX-08 | UI-03,QUE-01,P0 · E2E | Doble click/Enter/refresh del submit con response lenta. | Bloqueo visual y mismo key; un lote. |
| UX-09 | UI-04,P0 · E2E | IG published, FB failed, TT draft_ready fixture. | Parcial/estado literal por destino, draft no publicado. |
| UX-10 | UI-04,P0 · E2E | Seleccionar retry FB seguro tras parcial. | Solo FB reintenta; IG y TT intactos. |
| UX-11 | UI-04,P0 · E2E | Estado uncertain/submitted y usuario busca retry/cancel. | Explica bloqueo/reconcile; no CTA de reenvío peligroso. |
| UX-12 | UI-04,ERR-02,P1 · E2E | Token expirado/invalid format/429 fixtures. | Acción específica reconnect/adaptar/esperar; no raw exception. |
| UX-13 | UI-04,P1 · E2E | Offline durante carga y recarga; volver online. | Estado real recuperado, no contador ficticio ni POST automático. |
| UX-14 | UI-04,P1 · E2E | Historial, filtro por estado/fecha/red y abrir lote. | Navega sin nuevo envío; estado y datos correctos. |
| UX-15 | UI-05,P1 · E2E | Ver UI con 320/390/768/1024/1440 px y zoom 200%. | No overflow horizontal, revisión/acción visible y legible. |
| UX-16 | UI-05,P1 · E2E | Tab/Shift+Tab/Enter/Esc, carga y confirmación. | Focus visible, orden lógico, diálogo accesible/focus restituido. |
| UX-17 | UI-05,P1 · E2E | Screen reader labels/live region, contraste medido, reduced motion. | Estados no por color solo, anuncios útiles, interfaz reducida. |
| UX-18 | UI-01,FND-02,P0 · E2E | Abrir demo sin backend/token y simular resultado. | Etiqueta demo visible; sin claims cuenta conectada/publicación real ni requests a redes. |
| UX-19 | UI-02,SEC-01,P0 · E2E | Caption fixture contiene HTML/script inert. | Render como texto; no ejecución ni escape de privacidad. |

## Casos pendientes — conectores oficiales

Cada LIVE exige cuenta/entorno de prueba permitido, app autorizada, video propio, validación de permisos y permiso específico del propietario para la publicación. Si no hay acceso, no ejecutar y registrar SKIP razonado; conservar modo deshabilitado.

| ID | Req./prioridad · nivel | Precondición y acción | Resultado exigido |
| --- | --- | --- | --- |
| IG-01 | IG-01,P0 · I | Fixture profesional válido vs cuenta no elegible y variantes login. | Solo cuenta habilitada y token/host correcto; no mezcla scopes. |
| IG-02 | IG-02,P0 · I | Crear container → IN_PROGRESS/FINISHED → media_publish. | Guarda container ID, no publish temprano, CONFIRMED solo al verificar. |
| IG-03 | IG-02,P0 · I | Container expirado/error, respuesta publish ambigua. | No container/publish nuevo hasta conciliación; acción segura. |
| IG-04 | IG-02,P0 · LIVE | Cuenta profesional autorizada, asset propio y consent. | Media ID/estado confirmado; evidencia sana; no publicar otra vez. |
| FB-01 | FB-01,P0 · I | Page con y sin permiso; perfil personal arbitrario. | Solo Page autorizada, rechaza destino no elegible. |
| FB-02 | FB-02,P0 · I | START, transfer, FINISH y pending status. | Persist video/session ID; upload no significa publicado. |
| FB-03 | FB-02,P0 · I | Transfer incompleta, FINISH aceptado + timeout. | Reanuda según API o reconciliar; cero FINISH duplicado ambiguo. |
| FB-04 | FB-02,P0 · LIVE | Page autorizada y video propio, confirmación explícita. | Video ID/estado final verificado sin reenvíos. |
| TT-01 | TT-01,P0 · I | Sin auditoría/acceso válido o producto ineligible según docs. | Direct público bloqueado; manual o draft autorizado si cumple. |
| TT-02 | TT-02,P0 · I | Draft upload fixture accepted→draft_ready. | Requiere terminar en TikTok; estado nunca PUBLISHED. |
| TT-03 | TT-03,P0 · I | Creator info cambia privacy/disclosures o duración antes de confirm. | Preflight actualizado y reconfirmación obligatoria. |
| TT-04 | TT-03,P0 · I | Privacidad sin elegir/opción no permitida o disclosure incompleto. | No POST de init; error por opción. |
| TT-05 | TT-03,P0 · I | FILE_UPLOAD/PULL_FROM_URL con host no verificado. | Solo método/host permitido, error safe sin transferencia ilícita. |
| TT-06 | TT-02,TT-03,P0 · I | init publish_id persistido, poll timeout, quota reached. | No init repetido ambiguo; estado y retry conforme. |
| TT-07 | TT-02,P0 · LIVE | Aprobación upload/draft verificada y cuenta/media autorizadas. | Borrador en destino confirmado; no publicar público automáticamente. |
| TT-08 | TT-03,P0 · LIVE | Direct Post audit, scopes, creator_info, privacidad y consent verificados. | Estado público/privado según elección confirmada por proveedor; incapacidad = bloqueado. |

## Casos pendientes — errores, resiliencia y operación

| ID | Req./prioridad · nivel | Precondición y acción | Resultado exigido |
| --- | --- | --- | --- |
| EX-01 | ERR-01,P0 · U | Simular 400/401/403/409/429/5xx y malformed errors por stage. | Error estable, categoría segura; HTTP code solo no decide retry. |
| EX-02 | ERR-01,P0 · U | Error/receipt faltante, campos inesperados, env con clock malformed. | No falso éxito ni job congelado; estado/acción controlada. |
| EX-03 | ERR-01,SEC-01,P0 · I | Provider error incluye bearer, token en query, signed URL y raw media/title. | Response/log sanitizados, trace ID permitido sin credenciales. |
| EX-04 | ERR-02,P1 · E2E | Errores de preflight por IG y TT; FB sano. | Mensaje específico por destino, permite retoque/review sin alterar otros. |
| EX-05 | ERR-02,QUE-03,P0 · E2E | Re-auth tras action_required con caption cambiado. | Nueva revisión cuando payload/consent cambian, no envío por login. |
| EX-06 | ERR-01,QUE-03,P0 · I | Reconciliación confirma ausencia inequívoca vs sin evidencia. | Solo primera habilita safe retry; otra mantiene uncertain. |
| OX-01 | OBS-01,P1 · OPS | Correr fixture 10 PUBLISHED, 6 pending, 2 uncertain, 1 quota, 1 draft. | Métricas y estados coinciden, alerts actionable, sin datos sensibles. |
| OX-02 | OPS-01,P0 · OPS | Backup DB+objetos, corromper copia local, restore y reconcile pendientes. | Recuperación comprobada; outbound pausado hasta resolver efectos remotos. |
| OX-03 | OPS-02,P0 · OPS | Saturar cola de un tenant/provider y concurrent processing de otro sano. | Backpressure/cotas; otro tenant progresa; API no se cae. |
| OX-04 | OPS-02,P1 · OPS | 100 clientes control API durante 5 min con media jobs activos; medir hardware/version. | p95 local <500ms objetivo o plan corregido por medición; sin claim de producción. |
| OX-05 | SEC-01,P0 · OPS | Revisar dependencia/secrets/IDOR, CSRF OAuth, SSRF y webhook. | Cero defectos P0/P1; repro y cobertura documentados. |
| OX-06 | OPS-02,P0 · OPS | Simular outage DB/provider y restart; incident runbook. | Se pausa solo afectado cuando seguro, no duplica, restore/alerta trazable. |
| OX-07 | REL-01,P0 · OPS | Release flag Direct Post sin audit/scopes/review o deploy sin permiso. | Deshabilitado; checklist no permite activar/deploy real. |
| OX-08 | REL-01,P0 · OPS | Ejecutar rollback de app en entorno local con accepted jobs existentes. | No revertir remoto ficticiamente; reconciliar y compatibilidad esquema validada. |

## Casos diferidos para H6 (todavía PLAN, no criterios P0/P1 del MVP)

| ID | Req./prioridad · nivel | Precondición y acción | Resultado exigido |
| --- | --- | --- | --- |
| FUT-01 | FUT-01,P2 · I | Crear schedule con consentimiento vigente; modificar creator info, revocar permiso o mover hora antes de due_at. | No enviar snapshot obsoleto; reconfirmación o cancelación explícita; respetar política de provider. |
| FUT-02 | FUT-02,P2 · E2E | Generar sugerencia IA de copy, editar y rechazar; habilitar/retirar analytics opt-in. | No publicar por generar/rechazar; consentimiento final independiente y analytics revocables. |

## Reporte y gate

Plantilla para añadir un resultado de prueba real (no rellenar con suposición):

```text
case_id:
commit_or_artifact:
level: REF|U|I|E2E|LIVE|OPS
environment/version:
occurred_at_utc:
command_or_steps:
fixture/preconditions:
expected:
actual:
evidence_sanitized:
result: PASS|FAIL|SKIP
defect_id_and_severity:
```

Consultar [gate final del MVP](ONBOARDING-MVP-GATE.md). Gate por hito del plan: todos los casos P0 y P1 aplicables deben pasar con evidencia del nivel declarado o la funcionalidad permanece fuera del release; rerun tras cambios. Los LIVE bloqueados por acceso o aprobación no se cuentan como FAIL del núcleo ni equivalen a PASS de integración. Cerrar la entrega con total real (pasaron/fallaron/skip), matriz planificada restante, nombre de branch/commit, limitaciones y pruebas que aún requieren cuenta autorizada o entorno productivo.

## Incremento de hardening privado (25/12/2026)

| ID | Requisito | Caso verificable | Capa |
|---|---|---|---|
| ACCOUNT-01–03 | AUTH-01, SEC-01 | Configuración explícita, cifrado autenticado, enlaces sin secretos en URL HTTP | Unit fixtures |
| ACCOUNT-04–11 | AUTH-01, AUTH-02, SEC-01 | Registro y recuperación no enumeran, hash de token, vencimiento, replay, revocación de sesiones, locks, outbox durable y límites | PostgreSQL real |
| ACCOUNT-12–14 | UI-05, AUTH-01, SEC-01 | Fragmento eliminado, cookie y flujo real de registro/verificación/reset, CSRF y recuperación en otra sesión | Web, Chromium/HTTP, PostgreSQL |
| RENEW-01 | AUTH-04, IG-01, FB-01, TT-01 | Ventanas de renovación por proveedor, expiración de Facebook sin refresh inventado, scheduler por red y aborto | Unit fixtures |
| RENEW-02 | AUTH-04, QUE-02, QUE-03 | Dos pools compiten, rotación cifrada una vez, lease vencido, estado incierto sin reenvío, defiere trabajo con publicación vinculada | PostgreSQL real |
| INGRESS-01 | SEC-01, OPS-02 | IP canónica, HMAC, peer no spoof, cuotas compartidas, clave mismatched, límite global sin crecimiento de filas | Unit + PostgreSQL real |
| INGRESS-02 | SEC-01, AUTH-02 | HTTPS real 429/503 impide dispatch y enqueue; workspace derivado de sesión; Retry-After acotado | Unit, TLS/HTTP, bootstrap con PostgreSQL |
| INGRESS-03 | UI-04, QUE-01, OPS-02 | 429 en compositor conserva el mismo idempotency-key y snapshot al reintentar | Web + Chromium fixture |

Consultar [cuentas](ACCOUNT-SECURITY.md), [renovación](OAUTH-RENEWAL.md) y [gate de seguridad](PRODUCTION-HARDENING.md). Ningún caso invoca un proveedor, despliegue o correo real. Los resultados ejecutados se informan por separado del plan.
