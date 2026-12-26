# SocialPublish — plan maestro de ingeniería y producto

**Versión:** 1.0 · 24/12/2026. Documento de ejecución, no certificado de producto terminado. Complementa el [roadmap original](ROADMAP.md), la [arquitectura](ARCHITECTURE.md) y los [requisitos de APIs](PLATFORM-APIS.md). Los próximos hitos dependen de prueba técnica y permisos reales, no de una fecha inventada. Ver [criterios obligatorios de cierre del MVP](ONBOARDING-MVP-GATE.md).

## Visión y alcance

Una sola subida y tres destinos de video vertical en una experiencia de escritorio y móvil clara. Cada cuenta decide qué se publica, el texto y las opciones permitidas, y conserva confirmación independiente. Un usuario debe poder recuperar una publicación parcial sin duplicar las que ya completaron.

**MVP:** onboarding opcional de cuatro pasos, login de aplicación, workspaces, roles, conexiones autorizadas y su estado, biblioteca de video, compositor, preflight, revisión, envío asíncrono, historial/resultados y acciones seguras. Instagram Reels y Facebook Reels son objetivos de integración; TikTok ofrece borrador/manual cuando elegible, y Direct Post público solamente si se demuestra aprobación y acceso. No se ofrece garantía de tres publicaciones públicas simultáneas. No se construye un automatizador de navegador ni una herramienta para evadir revisiones de proveedores.

**Diferido:** calendario avanzado, edición audiovisual, copy por IA, pagos, auto-repost, aplicaciones móviles nativas y Redis sin evidencia de carga. **Métricas:** interfaz de comparativa aprobada por el propietario; las métricas reales se integran después de OAuth/publicación confirmada, ver [analítica](ANALYTICS.md). No se añaden redes distintas a las tres solicitadas antes de aprobar el núcleo. El alcance de cuentas/planes comerciales se decide después de confirmar la viabilidad de TikTok.

### Reglas no negociables

1. Nada se envía por seleccionar el video, previsualizarlo, conectar una cuenta o refrescar una pantalla. Publicación = consentimiento explícito para snapshot exacto de video, cuenta, texto, opciones y privacidad.
2. Reenvíos solo cuando el efecto remoto es inequívocamente inexistente o la fase es idempotente según documentación; las confirmaciones externas no pueden deshacerse con un rollback local.
3. Nunca se muestra "Publicado" por un 200 HTTP, transferencia completa, ID recibido, borrador o estado simulado.
4. Credenciales server-side cifradas, archivos privados, permisos por tenant/rol y estado de conexión vigente. API y worker verifican ownership.
5. Proteger original y aspectos artísticos; no recortar, ampliar, degradar ni alterar sin aprobación. Aplicar perfil compatible por destino según preflight.
6. Evidencia antes de merge/deploy: reproducir pruebas, resultados y limitaciones, usando QA local y GitHub Actions de solo lectura autorizados; nunca publicar ni desplegar desde las pruebas.

## Backlog de requisitos y criterios de aceptación

P0 = imprescindible para la fase o bloqueo de seguridad/publicación; P1 = imprescindible para experiencia beta usable; P2 = posterior al núcleo. Dependencias son IDs de esta tabla. Las pruebas referencian estos IDs en [QA](QA-TEST-PLAN.md). Los umbrales son objetivos de diseño a verificar, no mediciones existentes.

| ID | Hito/prio | Entregable y salida observable | Depende |
| --- | --- | --- | --- |
| FND-01 | H0/P0 | Núcleo de dominio con estados por destino, snapshot, idempotencia y fan-out; ejecutar test y demo sin red. | — |
| FND-02 | H0/P1 | AGENTS y 6 skills de repo validables, plan/QA/error contract y evidencia sin secretos; reproducibles desde raíz. | FND-01 |
| INF-01 | H1/P0 | Workspace con Node 24, API Nest, Next y worker, versiones fijadas/lockfile, arranque local, lint y tipos de las capas implementadas. | FND-01 |
| INF-02 | H1/P0 | Compose local (Postgres, API, worker, storage, web), configuración por env validada al inicio; health/readiness y restart conservan datos. | INF-01 |
| INF-03 | H1/P0 | Migraciones con FK compuestas, unique de idempotencia y destino/remote event; bootstrap y upgrade verificables, rollback o forward-fix documentado. | INF-02 |
| AUTH-01 | H1/P0 | Login/sesiones y roles owner/admin/editor/viewer; matriz servidor prueba todos los roles y outsider. Logout/expiración bloquean acceso. | INF-01, INF-03 |
| AUTH-02 | H1/P0 | Workspaces, membresía y conexiones con ownership explícito; IDs válidos de otro tenant no revelan recursos ni permiten mutación. | AUTH-01 |
| AUTH-03 | H1/P0 | OAuth oficial con state vinculado y único, PKCE soportado, callback exacto y scopes mínimos; código/token no visible a cliente ni logs. | AUTH-02 |
| AUTH-04 | H1/P0 | Cifrado de token/refresh, lock de renovación, rotación de key, actualización scopes, desconexión y revocación; worker bloquea nuevas llamadas. | AUTH-03 |
| QUE-01 | H1/P0 | Crear publicación + destinos + jobs en una transacción con key/digest por tenant. Concurrent same-key = un lote; payload diferente = conflicto. | INF-03, AUTH-02 |
| QUE-02 | H1/P0 | Worker lease/fencing, due_at, stage, attempts, durable remote_id; dos workers no crean dos efectos para una entrega. Recuperación tras crash. | QUE-01 |
| QUE-03 | H1/P0 | Estados y eventos monotónicos, policy retry/uncertain; eventos repetidos/tardíos y lease vencido tras potencial efecto no duplican. | QUE-02 |
| QUE-04 | H1/P0 | Webhook con firma/anti-replay/dedupe y snapshot polling bounded; status fetch no provoca publish; reconciliación bloquea incertidumbre. | QUE-03, AUTH-04 |
| MED-01 | H2/P0 | Upload firmado por tenant con progreso, expiry y cancelación, clave random e integridad SHA-256; HTTP API no bufferiza archivo completo. | AUTH-02, INF-02 |
| MED-02 | H2/P0 | FFprobe aislado valida bytes, contenedor, codec/duración/dimensiones, tamaño; recursos con límites y cleanup de inválidos. | MED-01 |
| MED-03 | H2/P1 | Original inmutable y rendiciones por perfil, no crop/upscale automático; preflight informa incompatibilidad y propone adaptación explícita. | MED-02 |
| MED-04 | H2/P0 | Lifecycle retiene media durante job; limpieza de expirados/orphans, borrado por owner y acceso privado auditables. | MED-01, QUE-02 |
| UI-01 | H2/P1 | App responsive español con navegación, onboarding, estado de conexión y biblioteca; a 320–1440 px sin scroll horizontal, controles accesibles. | INF-01 |
| UI-02 | H2/P0 | Compositor con video local preview, destinos elegibles, captions separados, validación y cambios pendientes; sin llamada de publicación desde preview. | UI-01, MED-02 |
| UI-03 | H2/P0 | Preflight/review muestra selección de cuentas, caption, modo y privacidad exigibles; consentimiento ligado a snapshot. Editar fuerza reconfirmación, doble clic deduplica. | UI-02, AUTH-03, QUE-01 |
| UI-04 | H2/P1 | Estado por destino, progreso verificable, error con acción, historial, retry seguro/cancel y resultado parcial. Borrador e incierto nunca figuran publicados. | UI-03, QUE-03 |
| UI-05 | H2/P1 | Keyboard navigation, elementos etiquetados, foco visible, contraste WCAG 2.2 AA objetivo, estados no solo por color; móvil y escritorio con pruebas reales de browser. | UI-01–04 |
| IG-01 | H3/P0 | Validar login variant y cuenta profesional/scopes, fixture de permisos y refresh/revoke, confirmar requisitos de review con docs oficiales. | AUTH-03, AUTH-04 |
| IG-02 | H3/P0 | Crear contenedor, persistir ID, esperar readiness, publish y confirmar media; fixture de timeout final bloquea retry; prueba autorizada separada. | IG-01, QUE-03, MED-03 |
| FB-01 | H3/P0 | Page identificada/administrada y permisos de contenido verificados con token de Page; perfiles personales no arbitrarios. | AUTH-03, AUTH-04 |
| FB-02 | H3/P0 | START/transfer/FINISH y confirmar Reel; reanudación según API, no declarar upload completo como publicación; prueba autorizada separada. | FB-01, QUE-03, MED-03 |
| TT-01 | H4/P0 | Revisar elegibilidad del producto y aprobación/acceso, registrar evidencia versionada; si no cumple, desactivar API inaplicable y exportación manual. | AUTH-03, UI-03 |
| TT-02 | H4/P0 | Draft upload autorizado (si elegible) y estado "borrador listo; termina en TikTok", nunca público. Manual export claro cuando no disponible. | TT-01, MED-03, QUE-03 |
| TT-03 | H4/P0 condicionado | Direct Post solo con revisión/acceso y privacidad permitida explícita; creator_info fresco al confirmar, toggle disclosure e interacciones, reconciliar publish ID. | TT-01, QUE-04 |
| ERR-01 | H1/P0 | Contrato de errores estable, safe message, retryable/policy, correlation/target IDs, sin raw provider payload ni secretos. | FND-01, INF-01 |
| ERR-02 | H2/P0 | UI transforma errores por campo o destino en acción concreta, reconnect/espera/reevaluación/manual; no esconder parciales ni aplicar retry masivo ciego. | ERR-01, UI-04 |
| OBS-01 | H5/P0 | Métricas por stage/provider (cola, lag, throughput, uncertain, token, cuotas), logs sanitizados, alertas y trazas end-to-end. | QUE-03, ERR-01 |
| OPS-01 | H5/P0 | Backup cifrado/Postgres+objetos consistentes, restore comprobado, retención y limpieza, rollback app sin repetir remote effects. | INF-03, MED-04 |
| OPS-02 | H5/P0 | Circuit/backpressure, límites por tenant/media, incident response y conciliación de resultados inciertos; benchmark local documentado. | QUE-04, OBS-01 |
| SEC-01 | H5/P0 | Auditoría de autorización, IDOR, OAuth, SSRF, webhook, XSS, secrets, decoder, supply chain; cero defectos P0/P1 sin resolver. | AUTH-04, MED-02, QUE-04 |
| REL-01 | H5/P0 | Integración autorizada por proveedor confirmada o flag desactivado, checklist release/privacidad, validación de restore y rollback; deploy con aprobación. | H1–H5 gates |
| FUT-01 | H6/P2 | Programación y calendario solo si política/consent permiten; si cambia creator info o permisos, exigir nueva confirmación. | REL-01 |
| MET-01 | H2/P1 | Dashboard por publicación, ejemplo explícitamente ficticio, filtros, snapshots y métricas parciales sin falsos datos. | UI-04 |
| MET-02 | H5/P1 | Lectura de métricas real opt-in, con autorización/ownership, snapshots persistidos, backoff y alcance no sumado entre redes. | MET-01, AUTH-04, IG-02, FB-02, TT-01 |
| FUT-02 | H6/P2 | IA sugerencias/copy; no publicación sin aprobación. | REL-01 |

Hitos H1 y H2 pueden desarrollarse en paralelo tras estabilizar contratos. Ninguna tarea de UI autoriza conectar una cuenta o enviar un video.

## Hitos de entrega y gates

| Hito | Salida antes de marcar completo |
| --- | --- |
| H0 Base | Repo, arquitectura, planes/skills, dominio ejecutable y tests reales de referencia; documentación distingue mocks. El núcleo previo a esta fase tenía 20 tests locales; no había OAuth, DB real ni APIs. |
| H1 Plataforma local | Checkout reproducible; Nest/worker/PostgreSQL reales, migraciones y autorización; pruebas de rollback/locks/idempotencia/concurrencia y seguridad. Sin requerir conexión de red social. |
| H2 Compositor y medios | Vista real web, preview, upload/preflight, review, event/status UI y resultado parcial; navegador probado escritorio y móvil; test de media malformada; todos los controles tienen comportamiento funcional o se muestran expresamente no disponibles. |
| H3 Meta | Pruebas HTTP fixtures completas; aprobación/permisos/authorized test accounts verificadas; una publicación propia controlada por proveedor solo con autorización específica, IDs y estados comprobados. Si acceso no existe, flag off y documentar bloqueador. |
| H4 TikTok | Decisión comercial de elegibilidad, documentación/auditoría, UX completa creator_info y tests de autorización. Con o sin Direct Post, nunca mostrar un borrador como publicado. |
| H5 Beta segura | Pruebas P0/P1 pasan, load test bajo objetivos, backup/restore medido, threat model, retención, operación/recovery y feature flags. Usuario aprueba deployment y cada uso real. |

## UX objetivo y diseño

- **Home:** estado de conexiones, botón Nuevo video, últimos lotes con estado individual, vacíos útiles y resumen de borradores, no números falsos ni KPIs opacos.
- **Compositor:** escritorio 2 columnas (video vertical con preview y lado de configuración), controles de destino IG/FB/TT con fallback, copy base + ajustes, revisión. Móvil flujo apilado, CTA accesible y avisos inline.
- **Resultado:** tres cards/filas con texto, última actualización, detalle y acción legal/segura. En caso parcial se destacan éxitos y pendientes; no se induce reenvío total. "Procesando" o "Verificando" nunca se confunden con éxito. "Resultado incierto" explica bloqueo y reconciliación.
- **Biblioteca e historial:** busca por caption/fecha/estado/red y abre resultado sin nueva publicación. Connected actual vs desconectado vs demo explícito. Reutilizar hace nuevo borrador, no duplicar automáticamente.
- **Accesibilidad:** texto 16px base objetivo, área táctil ≥44×44 para acciones principales, focus visible, estado por texto/icono además de color, contraste 4.5:1 para texto normal, teclado/label/reduced motion. Probar 320, 390, 768, 1024, 1440 y zoom 200%; contraste conforme al nivel objetivo no se afirma sin medir.
- **State coverage:** estado vacío, carga skeleton, validación por campo, error recuperable, offline, submitting, partial, incertidumbre, reconnect, éxito/finished draft y cancelar. Simulación claramente indicada en un entorno sin providers.

## Presupuesto de desempeño y seguridad medible (objetivos iniciales)

| Métrica/guardrail | Propuesta y método de verificación antes de beta |
| --- | --- |
| API control | p95 <500ms en local, 100 clientes/consulta durante 5 min con dataset sintético; upload directo y worker no bloquean HTTP. Reportar HW/versions y excluir upload/latencia remota. |
| Fan-out seguro | 100 solicitudes simultáneas de misma key: exactamente una publicación y N targets persistidos. Dos workers y timeout post-accept simulado: cero nuevos publish automáticos. |
| UI | TTI/INP medidos en browser con perfil apropiado, objetivo INP ≤200ms en interacciones no dependientes de red; 0 overflow a 320px. Publicación no se mide por un SLA simultáneo. |
| Media | Límite de subida inicial configurable antes de beta, p. ej. 200 MiB; FFprobe/transcode timeout y límites de CPU/RAM observables. Validar con archivos al límite, +1 byte y corruptos. No confundir límites producto con los de cada proveedor. |
| Retry | Máximo configurable por fase (referencia inicial 5 intentos) y jornada de reconciliación acotada; no reenvío por resultado ambiguo aun si el presupuesto no se agotó. |
| Seguridad | Cero accesos entre tenants y cero secretos/URLs firmadas en logs/UI de fixtures. Cero defectos P0/P1 abiertos. |
| Continuidad | Objetivo inicial RPO ≤24 h y RTO ≤2 h para demo/beta; comprobar restore controlado y reconciliar trabajos activos antes de reactivar outbound. |

Mediciones no ejecutadas quedan explicitadas en QA. Los objetivos se revisan tras un benchmark representativo y las cuotas/términos oficiales de proveedor.

## Definition of Done por PR y entrega

- [ ] IDs de requisitos y escenarios QA afectados; demostrar antes/después o nueva aceptación.
- [ ] Código ejecutable, lint/typecheck/formatter cuando estén configurados; scripts/lockfile correctos.
- [ ] Tests locales afectados y regresión completa; lista de PASS/FAIL/SKIP, entradas y entorno. Integración DB/browser/proveedor se informan por separado.
- [ ] Autorización/tenant, consentimiento inmutable, idempotencia, dedupe, estados, error seguro y accesibilidad revisados según alcance.
- [ ] Documentar setup, migración, downgrade/forward-fix, permisos y flags, impacto operativo, datos externos.
- [ ] Sin tokens, credenciales, medios personales, enlaces privados o secretos de fixture en repo. Sin trabajo real no autorizado ni consumo de Actions.
- [ ] PR y merge según autorización del propietario; deploy real separado.
- [ ] Actualizar estado de plan con evidencia y bloqueos, no con estimaciones convertidas en hechos.

## Registro de riesgos

| Riesgo | Impacto / mitigación verificable |
| --- | --- |
| TikTok excluye herramienta interna o limita a privado | P0 del objetivo triple público. Diseñar producto legítimo para creadores, validate docs/approval. Mantener draft autorizado/manual y estado honesto. |
| Meta review/permisos/cuenta no elegible | Feature flag off; simulación local clara, probar con cuenta autorizada solo cuando haya acceso. |
| Timeout ambiguo causa post duplicado | P0. Persistir ID y stage, UNCERTAIN, reconcile/no blind replay, pruebas de crash y late response. |
| Pérdida/expiración de tokens | Reauthorización y refresh serializado; cifrado/rotación y logs redacted. |
| Medio grande/corrupto, incompatibilidad | Upload directo, sandbox y backpressure, profile y preflight; conservar original. |
| Scope creep y dependencia cara | Priorizar H1-H4; obtener evidencia antes de Redis, IA, analytics o servicios pagos. |

## Incremento de preparación privada: AUTH-01, AUTH-04, SEC-01 y OPS-02

Se incorporaron [verificación y recuperación de cuentas](ACCOUNT-SECURITY.md), [renovación OAuth autónoma e independiente](OAUTH-RENEWAL.md) y [cuotas compartidas para reducir abuso](PRODUCTION-HARDENING.md). No se habilita registro público, no se conectan redes, no se configura un relay real y no se publica ni despliega. Las puertas H3/H4/H5 se mantienen hasta comprobar credenciales/permisos, medios productivos, backups, observabilidad y seguridad externa. Los fixtures no demuestran aprobación comercial de los proveedores.
