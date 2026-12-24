# Endurecimiento de la vista previa local

CodeQL realizó su análisis inicial de JavaScript/TypeScript y señalizó dos rutas de datos en la vista previa. Las fuentes son archivos de un input/drop y los destinos son las URL del elemento de video (ver regla js/xss-through-dom). El browser ya generaba object URLs; el análisis es una señal que requiere triage, **no se reprodujo ejecución de script**. No se descartan alertas ni se ocultan mediante exclusiones del scanner.

Se incorpora una frontera explícita en `lib/media-preview.ts`: sólo se aceptan object URLs blob del mismo origen, con identificador opaco de UUID permitido, sin credenciales/parámetros/fragmentos ni protocolos alternativos. Se reconstruye el URL con codificación del segmento de ID y se usa exclusivamente la salida validada para metadata y renderizado. Los errores de creación/rechazo son mensajes seguros propios; no se muestra excepción cruda. CSP limita medios a self/blob y los archivos son locales; FFmpeg, storage y servidores reales todavía requieren sus propios gates.

- Tres unitarios cubren object URLs válidas, protocolos/orígenes alternativos y token/autoridad inválidos.
- Playwright añade controles de fábrica URL corrupta (la validación explícita no existía y el caso fue rojo en la compilación anterior), creación fallida con excepción y URL legítima que se elimina normalmente.
- La regla se vuelve a evaluar con CodeQL sobre el candidato. Las alertas de main no deben considerarse cerradas hasta comprobar un scan de main posterior a su integración.
- No se habilitan reglas de exclusión ni supresión de alertas.

Consultar [seguridad y gates](SECURITY-THREAT-MODEL.md). No confundir validación de URL de previsualización con validación antiviral/codec y aislamiento de contenido de usuario en producción.
