# Revisión de seguridad Next.js — 24/12/2026

## Dependencias verificadas, no solo la declaración de package.json

- `package-lock.json`: Next **16.5.3**, React/React DOM **19.3.1**, Sharp **0.35.6** y libvips Linux **1.3.5**. `npm view` confirmó Next 16.5.3 y React/React DOM 19.3.1 como versiones estables `latest` en esta fecha.
- `npm audit --omit=dev` y `npm audit` completos del frontend: **0 vulnerabilidades** reportadas en todas las severidades. GitHub Advisory Database filtrada por versión (`affects=next@16.5.3`, `react@19.3.1`, `react-dom@19.3.1`): 0 avisos aplicables devueltos; sin paginación adicional. Esto es evidencia de avisos conocidos, no garantía absoluta.
- [Next.js December 2026 Security Release](https://nextjs.org/blog/december-2026-security-release): los ocho avisos publicados el 15/12 fueron corregidos en 16.5.2; nuestro 16.5.3 está fuera del rango afectado. [Lista oficial de avisos](https://github.com/vercel/next.js/security/advisories).
- [RCE de optimización de imágenes en Linux, GHSA-2464-fhr4-w9xw](https://github.com/vercel/next.js/security/advisories/GHSA-2464-fhr4-w9xw): corregida en Next 16.4.1 y Sharp >=0.35.5; ambas versiones fijadas son superiores. [RCE de Windows en versiones anteriores a 16.3.3](https://github.com/vercel/next.js/security/advisories/GHSA-p293-qw3h-jr36) también queda fuera del rango.

## Revisión de superficie de ataque actual

| Familia de avisos del 15/12 | Estado en el prototipo |
| --- | --- |
| Credenciales en redirecciones de Server Actions | Release corregido; no hay Server Actions ni credenciales de plataforma. |
| Exposición de .next por distDir inseguro | Release corregido; ubicación .next por defecto y no copiada a public/. |
| Memoria en HEAD de rutas streaming | Release corregido; no hay Route Handlers streaming. |
| DoS en procesamiento de imágenes TIFF/PNG | Release corregido; el procesamiento de imágenes de Next es innecesario. Desactivamos el endpoint, SVG y orígenes remotos. |
| XSS mediante prefetch de Link | Release corregido; no hay Link a destinos de usuario. Vista previa blob local validada en PR #2. |
| Bypass de autorización por Proxy | Release corregido; cuando incorporemos auth, verificar cada acceso cerca de la API/repositorio, nunca únicamente en middleware/proxy. |
| Descarga de fuentes en Turbopack | Release corregido; no hay next/font ni descargas remotas de fuentes en el código. |

Prueba QA-SEC-04: con un PNG local inocuo, la base 16.5.3 todavía exponía el optimizador y devolvía HTTP 200. Tras desactivarlo, la prueba local reprodujo HTTP 404 en el mismo request de optimización, mientras el PNG original y el panel siguieron en HTTP 200. El caso e2e automatizado y el smoke Docker verifican además `/_next/image` sin parámetros en 404. Esto reduce superficie no utilizada, no atribuye una vulnerabilidad explotable al release corregido. El test no contiene exploit ni realiza peticiones externas.

Las conexiones OAuth/credenciales reales, DB, autenticación y CSP con nonce o hashes todavía no están integradas; no declarar seguro el despliegue público. Se requieren controles de sesión, autorización a nivel de datos/tenant, TLS, CSP de scripts, límites y escaneo/preflight de cada actualización. La mitigación de código no reemplaza el monitoreo de avisos ni la actualización de lockfiles/base OS. El Docker QA comprueba contenedores localmente aislados sin publicar contenido.

**Evidencia local:** 173/173 pruebas (49 dominio, 39 HTTP API, 44 web unitarias, 5 security y 36 E2E Chromium/HTTP), build Next y TypeScript aprobados; documentación y preflight aprobados. La siguiente ejecución Docker QA deberá confirmar también el cierre del endpoint en los contenedores.
