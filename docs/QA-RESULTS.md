# Evidencia de QA — paquete de fundamentos y panel

Fecha: 24/12/2026. Plataforma de ejecución: Node 24.24.0, entorno Linux local. No se conectaron cuentas ni se llamó a APIs sociales. No se ejecutó GitHub Actions.

| Suite | Comando | Resultado observado |
| --- | --- | --- |
| Dominio | `npm test` | 49/49 PASS (incluye 20 históricos y 29 nuevos) |
| API NestJS | `npm run test:api` | 22/22 PASS, incluye TypeScript estricto y HTTP real en 127.0.0.1 |
| Frontend | `npm run test:web` | 9/9 PASS, lógica de simulación y validación |
| Navegador (Chromium) | `CHROMIUM_PATH=<chromium> npm run test:browser` | 3/3 recorridos E2E PASS, 1440/1280 desktop y 390×844 mobile |
| Build Next.js producción | `npm run build:web` | PASS, compilación y TypeScript verificados |
| Documentación | `npm run check:docs` | 6 skills y enlaces locales |
| Simulación de dominio | `npm run demo` | Meta simulado + TikTok borrador simulado |
| Auditoría paquetes prod | `npm audit --omit=dev` en apps/api y apps/web | 0 vulnerabilidades reportadas por registro al momento de la consulta |

Total de pruebas automatizadas: **83** (49 dominio + 22 API + 9 lógica web + 3 navegador), sin sumar el baseline dos veces. El dominio reproduce 14 defectos antes de la corrección; después todos pasan. Se completó además revisión visual de las capturas de escritorio, móvil e historial. Los tres recorridos E2E usan archivo MP4 sintético local silencioso; prueban consentimiento, captions independientes, error parcial, reintento solo de Facebook, bloqueo ante respuesta incierta, historial local y navegación/responsive sin desbordamiento. No prueban redes externas.

La [matriz de QA](QA-TEST-PLAN.md) contiene 125 escenarios trazables (20 pruebas históricas observadas y 105 casos planificados); esta cifra **no indica 125 ejecuciones**. Parte de los escenarios ya tiene cobertura del presente lote, pero se mantiene el estado de aceptación pendiente hasta verificar el caso completo en el entorno correspondiente.

## Correcciones verificadas en dominio

Validación estricta de forma/IDs/caption/fecha/key; canonicalización UTC; snapshot inmutable; rejection de receipt malformado; límites de backoff; sanitización de errores; reloj inválido; confirmaciones remotas fuera de enum, repetidas o contradictorias; timeout/abort local sin reenvío ambiguo; adapter ausente; regulación de intentos; cancelación idempotente; prevención de reenvío si hay ID remoto; restricciones de modo/privacidad y separación por workspace.

## No verificado todavía

OAuth autenticado, scopes/permisos de proveedor, Meta y TikTok reales, PostgreSQL/locks distribuidos, persistencia, almacenamiento real/chunks, FFmpeg en worker aislado, recuperación de proceso, auditoría pública de TikTok y App Review. Ninguna conclusión de disponibilidad real ni seguridad productiva se deriva de la simulación local.
