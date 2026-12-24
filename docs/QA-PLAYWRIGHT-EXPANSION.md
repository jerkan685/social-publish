# Auditoría ampliada de Playwright

Base de auditoría: PR #2, commit `0fe8de746bf531776393ba6343d885882909e588`. Los 54 archivos locales coincidían con la versión remota conocida antes de modificar. Fecha 24/12/2026.

## Fallos reproducidos con navegador real (fase roja)

Cinco casos se ejecutaron primero contra la compilación de la base sin arreglos. **0/5 PASS, 5/5 FAIL**.

| ID | Reproducción observable | Corrección |
| --- | --- | --- |
| QA-E2E-01 | Dos pestañas abiertas; al crear en una, la segunda no ve el nuevo lote y puede reemplazar el historial. | Lectura actual por operación, sincronización mediante eventos storage y serialización con Web Locks cuando están disponibles. |
| QA-E2E-02 | Borrar historial en una pestaña no lo limpia en otra. | Propagación de modificación/borrado y resultados tardíos no recrean lotes eliminados. |
| QA-E2E-03 | Forzar QuotaExceededError en setItem: el resultado existe en memoria, pero la UI no advierte la pérdida de persistencia. | Modo temporal sólo en memoria; mensaje visible; no afirmar guardado durable. |
| QA-E2E-04 | Forzar SecurityError al leer una historia existente: el efecto de montaje escribía una lista vacía y eliminaba los datos anteriores. | Carga inicial estrictamente de lectura; degradar sin escribir si no se puede leer. |
| QA-E2E-05 | Forzar fallo de almacenamiento de onboarding: el paso cambia pero no se avisa que el progreso no se podrá conservar. | Mensaje visible por fallo de lectura/escritura; permite seguir en la pestaña. |

Los cinco casos pasan con la versión corregida. El almacenamiento probado es el de una **demostración local**, no una base de datos productiva.

## 20 recorridos añadidos (Playwright + Chromium)

| ID | Escenario |
| --- | --- |
| 01–05 | Regresiones de fallos anteriores, sincronización y aviso de almacenamiento. |
| 06 | Doble confirmación rápida: un solo lote. |
| 07 | Eliminar historial con simulaciones pendientes: sin resurrección por timer tardío. |
| 08 | Video vacío/corrupto rechazado, selección válida posterior funciona. |
| 09 | Modal de revisión: foco atrapado con Tab/Shift+Tab y restaurado con Escape. |
| 10 | Caption de 2201 caracteres bloquea y el límite permitido conserva el flujo a 320 px. |
| 11 | Dos pestañas confirman casi simultáneamente, IDs distintos y ambos lotes completos con Web Locks. |
| 12 | Otro tab observa procesamiento previo como incierto, no reenvía ni reescribe el dato canónico; recibe actualización. |
| 13 | Interfaz 768 y 1024 px con texto largo y modal, sin scroll horizontal. |
| 14 | Archivo local disperso >100 MB rechazado antes de decodificación. |
| 15 | Metadata real de MP4 silenciosos sintéticos con 181 y 180 segundos; se respeta límite demo. |
| 16 | Caption con etiquetas HTML queda como texto, no ejecuta scripts; sin solicitudes de red social/exteriores. |
| 17 | Doble acción de retry Facebook no duplica intentos ni lote. |
| 18 | TikTok solo, escenario de Instagram incierto: no inventa error de un destino no seleccionado, conserva borrador. |
| 19 | Onboarding corrupto vuelve a bienvenida, selección individual por teclado. |
| 20 | Navegador sin Web Locks: sincronización secuencial best-effort de dos pestañas. |

También se añaden 4 pruebas unitarias de validación/proyección de historia: restauración de pending, separación de estado canónico y vista conservadora, preservación de otros destinos y tratamiento de registros dañados.

## Verificación

- Dominio: 49/49 PASS.
- HTTP API: 22/22 PASS.
- Web unitario: 40/40 PASS (36 previos + 4).
- Playwright navegador: 30/30 PASS (10 previos + 20).
- Resultado local: **141/141 PASS**, 0 FAIL; sin sumar casos planificados de aceptación. El resultado remoto de Actions se reporta por separado en el PR.
- Build Next.js/TypeScript PASS; 6 skills, 24 documentos y 45 enlaces locales validados.
- Los tests sólo utilizan fixtures generados silenciosos, navegación en loopback y almacenamiento de demostración. No se vinculan cuentas ni se publica en redes.

## Límites del mecanismo

* Web Locks serializa las operaciones entre pestañas compatibles del mismo origen. Si no está disponible, leer el almacenamiento inmediatamente antes de escribir y escuchar eventos reduce conflictos secuenciales; no ofrece garantía de exclusión concurrente en ese fallback.
* Si una pestaña no puede leer o escribir, deja de persistir cambios de esa sesión y avisa. Conserva el estado en memoria hasta que se cierre o recargue. No intenta sobreescribir datos que no pudo leer.
* El pending persistido puede provenir de otra pestaña activa o de una ejecución interrumpida. Una vista que no posee la simulación lo muestra incierto de manera conservadora, sin reenvío; no cambia por sí sola el estado compartido.
* Las futuras garantías de persistencia, concurrencia distribuida y publicación auténtica requieren PostgreSQL/worker y adaptadores reales. Los tests de navegador no sustituyen integración con proveedores ni el gate del MVP.
