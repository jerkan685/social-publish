# SocialPublish

Publica un mismo video en Instagram Reels, Facebook Reels y TikTok desde un solo lugar. Cada destino conserva su propio estado, texto, configuración, aprobación y resultado.

**Estado:** fase 0. Arquitectura, dominio ejecutable y pruebas locales. Todavía no hay interfaz web, integración OAuth, almacenamiento persistente ni publicaciones reales.

## Ejecutar el núcleo actual

Requiere Node.js 24. No requiere dependencias externas ni credenciales.

```bash
npm test
npm run demo
```

La demo usa adaptadores simulados; no envía contenido a ninguna red social. Un borrador de TikTok no se registra como publicación pública.

## Decisiones

- Monorepo TypeScript; interfaz Next.js, backend NestJS y worker separado.
- PostgreSQL como fuente de verdad y cola transaccional inicial; almacenamiento de objetos S3 compatible; FFmpeg en worker aislado.
- Integraciones oficiales mediante adaptadores desacoplados, nunca contraseñas de redes sociales ni automatizaciones de navegador.
- TikTok Direct Post público depende de auditoría y elegibilidad; hasta entonces, borrador autorizado o exportación manual.
- El usuario confirma el contenido y destinos antes de enviar. Sin publicación silenciosa ni reintentos que puedan duplicar posts.

## Documentación

- [Arquitectura](docs/ARCHITECTURE.md)
- [Integraciones y limitaciones](docs/PLATFORM-APIS.md)
- [Roadmap y criterios de aceptación](docs/ROADMAP.md)

El núcleo de referencia está en `packages/domain`. Pruebas con Node Test Runner, sin consumir GitHub Actions.

No se incluyen secretos ni tokens; no habilitar integraciones reales hasta completar las fases de seguridad y validación de proveedores.
