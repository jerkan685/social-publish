# QA del onboarding

Incremento sobre PR #2 (endurecimiento web). Fecha 24/12/2026. Node 24, navegador Chromium local.

## Resultado observado

- 49 tests de dominio, 22 de API HTTP, 36 de lógica web (26 previos + 10 onboarding), 10 recorridos Chromium (7 previos + 3 onboarding).
- **117 pruebas automatizadas locales aprobadas**, build de Next.js y TypeScript, validación de 6 skills y enlaces documentales.
- Los tres casos E2E nuevos cubren bienvenida/resume/completar con tres redes independientes, saltar/reabrir y preservar video y texto, y completar sin destinos a 390px; se verificaron ausencia de overflow en desktop, 320 y 390px y ausencia de errores JavaScript. 
- Las preferencias se guardan en el navegador; no son credenciales ni conexiones reales.
- GitHub Actions QA está configurado para ejecutar las mismas suites sin permisos de escritura, sin secretos ni publicación. Su primer resultado remoto se comprueba por separado.

## Pendiente

OAuth y conexiones reales; API/DB integrada con el panel. Ver gate en [ONBOARDING-MVP-GATE.md](ONBOARDING-MVP-GATE.md).
