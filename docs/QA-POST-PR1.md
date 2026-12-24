# QA posterior al merge del PR #1

Base reproducida: `main` commit `821c5406a2c39405d0a8d61b38b45383258051e0`; los 45 archivos se compararon byte a byte con el contenido del commit de GitHub antes de incorporar los casos adicionales. Fecha 2026-12-24. Todos los ensayos son locales; no se usaron cuentas, tokens ni APIs de redes sociales.

## Reproducción (antes de la corrección)

En la base se agregaron 16 casos de borde de frontend. Resultado: **10/25 PASS, 15/25 FAIL** (9 existentes + 1 de control + 15 nuevos rojos). Se reprodujo también en Chromium una instancia visible del historial TikTok dañado: aparecía una fila cuyo borrador pretendía estar publicado.

| Caso | Fallo demostrado en main | Corrección | Evidencia |
| --- | --- | --- | --- |
| QA-01/02 | Restore permitía estados de publicación incompatibles con el modo y plataforma | Rechazar la combinación imposible antes de mostrar historial | logic y browser para TikTok |
| QA-03 | Un destino inválido se descartaba, pudiendo convertir parcial en completado | Validación de lote completo, no filtrar sus destinos silenciosamente | logic |
| QA-04 | IDs repetidos representaban dos lotes con una misma identidad | Rechazar ambos duplicados y conservar lotes independientes válidos | logic |
| QA-05/06 | Contadores imposibles y reintento inventado por historial alterado | Límite por escenario, permiso de retry solo para rechazo inequívoco simulado | logic |
| QA-07/08/09 | Metadatos y tamaños NaN/Infinity/fraccionarios o fuera de rango podían aprobarse | Enteros seguros positivos, límites locales, dimensiones válidas | logic |
| QA-10 | Compositor no revalidaba el media antes de aprobar | Validar media en preflight y makeBatch | logic |
| QA-11 | Texto histórico largo se restauraba sin validar cap | Texto válido y acotado por destino | logic |
| QA-12 | Lote vacío producía resultado exitoso | Atención requerida | logic |
| QA-13 | Duración no válida producía texto incorrecto | Placeholder seguro | logic |
| QA-15 | Plataforma desconocida podía causar excepción o desaparecer sin aviso | Error controlado previo a deduplicar destinos | logic |
| QA-16 | Datos de escenario, identidad o fecha inválidos se aceptaban | Validación de intención antes de crear el lote | logic |

No se afirma que estos defectos generaran publicaciones externas: el front es una simulación local. El resultado confirma el riesgo de confiar en datos de historial corruptos y preflight incompleto.

## Resultado final

- Dominio: 49/49.
- NestJS API HTTP: 22/22.
- Lógica web: 26/26 (9 existentes + 16 casos de la reproducción + 1 control Unicode posterior).
- E2E Chromium: 7/7 (3 existentes + 4 nuevos).
- Total **104/104 pruebas**; build Next.js y TypeScript pasan. Los 15 rojos de lógica pasan tras corrección; la instancia visual roja de QA-01 pasa también.
- Los nuevos cuatro recorridos de browser verifican los registros dañados y aviso visible, selección rápida/remoción de video, cancelar revisión/desactivar destinos a 320 px y recuperación de estado pendiente sin reenvío después de recargar.
- No se ejecutó GitHub Actions ni publicación en ninguna red.

## Ejecutar

```bash
npm run install:apps
npm run test:all
# Chromium de Playwright y FFmpeg deben estar instalados.
npm run test:browser
```

Los 105 casos planificados de aceptación real siguen sujetos a implementación. La siguiente prioridad de QA será integrar UI/API y PostgreSQL real en un entorno local; luego OAuth y conectores oficiales con cuentas autorizadas. La simulación actual no demuestra fiabilidad de múltiples pestañas/procesos, carga remota ni confirmaciones reales.
