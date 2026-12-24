# Autenticación y espacios de trabajo de la demo local

El modo autenticado es una opción sobre la [demo conectada](CONNECTED-DEMO.md). Cada cuenta obtiene un espacio de trabajo propio y un dueño único. No hay invitaciones, roles adicionales, verificación de correo, recuperación de contraseña ni integración OAuth. Este entorno es **exclusivamente localhost**, nunca un servicio público.

Después de preparar los dos secretos privados descritos en la guía:

```sh
docker compose -f compose.yaml -f compose.persistence.yaml -f compose.connected.yaml -f compose.auth.yaml up --build -d --wait
```

Abrir http://127.0.0.1:3000, crear una cuenta de demo con correo ficticio y contraseña exclusiva de prueba (15 caracteres mínimo y 128 bytes máximo). El historial está en PostgreSQL y permanece al cerrar sesión/reiniciar. El historial monoworkspace anterior no se importa ni se mezcla con las cuentas. Para detener conservando datos usar los mismos cuatro archivos con `down`, no `down -v`.

## Diseño y límites de seguridad

- Migración 002 checksummed y transaccional crea usuarios, espacios y sesiones. Cada usuario tiene un único workspace dueño; la sesión tiene FK compuesta hacia ese dueño/espacio. No se acepta workspace proporcionado en el payload. Cada consulta de publicación deriva autoridad de la sesión vigente y filtra su workspace en la misma capa de almacenamiento.
- Contraseñas con salt aleatorio de 32 bytes y scrypt N=32768, r=8, p=3, hash de 64 bytes, comparación temporalmente segura. El servidor limita KDF simultáneas a dos, 5 intentos/cuenta y 30 globales/minuto en memoria; 100 usuarios máximo y 10 sesiones activas máximo por usuario. Los límites son de la demo, no rate limiting distribuido.
- Token aleatorio de 256 bits; solo su SHA-256 persiste. Vencimiento absoluto 8 horas comprobado en DB, rotación al iniciar sesión, revocación al salir y limpieza de tokens expirados durante login. La clave de servicio anterior no identifica al usuario.
- Next.js recibe el token únicamente por cookie host-only HttpOnly/SameSite Strict; nunca aparece en JSON, localStorage ni JavaScript de la página. HTTP solo en loopback: en producción exigir TLS, cookie Secure, dominio dedicado y protección CSRF ligada a sesión. Las cookies de localhost no aíslan puertos; usar solo credenciales ficticias y servicios locales de confianza.
- La API exige sesión y versión esperada de workspace en cada operación de historial y publicación. El header de vista **no concede autoridad**; solo evita que una pestaña antigua escriba/lea con la nueva cuenta cuando la cookie cambia. El cliente vuelve a verificar sesión al enfocarse o detectar cambio en otra pestaña. La vista local del navegador no se monta con datos de historial en modo autenticado.
- El gateway mantiene destino fijo, Host/Origin/Fetch Metadata, límites de cuerpo y errores sanitizados. El modo autenticado requiere PostgreSQL y clave de servicio; si se cae el backend no es posible cambiar silenciosamente al workspace común.
- Las publicaciones continúan simuladas; TikTok es borrador demo. No se crean apps ni conexiones sociales reales.

Para producción faltan verificación de identidad/correo, recuperación segura, MFA opcional, rate limits compartidos, roles y membresías múltiples, RLS, auditoría, gestión de secretos, TLS y privacidad/retención de datos.

## Pruebas

`npm run test:auth:postgres` y `npm run test:auth:browser` requieren una base exclusiva y desechable llamada `socialpublish_auth_test`. La suite API verifica salt/hash, token hash, login/revocación/expiry, workspace falso, UUID ajeno, replay de claves por workspace y persistencia tras reiniciar API. Playwright inicia Next/Nest reales, registra dos usuarios y comprueba historial independiente, cookie HttpOnly, logout y solicitudes cruzadas. Docker QA verifica el stack completo y persiste sesión y resultado tras reiniciar web/API/DB. No se utilizan cuentas externas.
