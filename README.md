# AWS Student Builder Groups UPC

Portal de la comunidad UPC San Isidro para gestionar accesos y convocatorias. El panel vive en `/dashboard`, los formularios en `/apply/:slug` y el servidor MCP en `/mcp`. La ruta `/` queda disponible para una futura landing page.

## Levantar en local

Requisitos: Docker con Compose v2.

1. Copia `.env.example` a `.env`. Conserva `APP_ORIGIN=http://localhost:3000`.
2. Define un correo y una contraseña de 12 a 128 caracteres para la cuenta propietaria. También define contraseñas independientes para `DB_PASSWORD` y `DB_ROOT_PASSWORD`.
3. Ejecuta:

   ```sh
   docker compose -f compose.yaml -f compose.local.yaml up -d --build
   ```

4. Abre [localhost:3000/login](http://localhost:3000/login) e ingresa como propietario. La convocatoria «Forma parte del Core Team» aparece en borrador. Revísala y pulsa **Publicar convocatoria** para obtener la URL pública.

El contenedor inicializa MariaDB y aplica las migraciones al iniciar. La cuenta propietaria se crea una sola vez. Después del primer arranque puedes retirar `OWNER_PASSWORD` del entorno. Cambia la contraseña existente en **Mi cuenta**.

## VPS o Dokploy

Usa `compose.yaml` como definición del proyecto. Configura el dominio HTTPS en el servicio `app` con puerto de destino **3000**. Pon el mismo origen en `APP_ORIGIN`, sin ruta adicional. Si un único Traefik está delante de la app, establece `TRUST_PROXY_HOPS=1`. Si tienes otra topología, usa la cantidad de proxies confiables de tu instalación.

`compose.yaml` deja MariaDB y la app sin puertos publicados en el host. El proxy reenvía el tráfico al contenedor web. El volumen `db_data` conserva la información entre reinicios. Antes de usarlo con datos reales, configura respaldos de ese volumen o de MariaDB y verifica una restauración. `GET /healthz` confirma que el proceso puede consultar la base.

Para arrancar la aplicación sin contenedores puedes usar Node.js 24+, MariaDB 11.8, `npm ci`, `npm run build` y `npm start`. Define `DATABASE_URL` o `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` y `DB_PASSWORD`. Mantén la sesión horaria de la base en UTC. Los reportes presentan las fechas en hora de Lima.

## Roles y convocatorias

| Rol base | Capacidades |
| --- | --- |
| Propietario | Cuenta única inicial. Tiene control de la plataforma y puede conceder o retirar el rol Administrador. |
| Administrador | Crea invitaciones, aprueba cuentas, promueve colaboradores a Core Team, asigna referentes y mantiene roles personalizados. Gestiona formularios, decisiones y sus propias conexiones MCP. |
| Core Team | Consulta a sus colaboradores activos. Puede recibir permisos adicionales mediante roles personalizados. |
| Colaborador | Ingresa al portal tras aceptar una invitación y recibir aprobación. Puede consultar su referente y recibir roles personalizados. |

Los permisos delegables son gestionar convocatorias, consultar postulaciones y consultar métricas. Los roles personalizados complementan al rol base. La autoridad para aprobar cuentas o candidaturas y el acceso MCP se comprueban directamente contra el rol base.

Una invitación es individual, vinculada a un correo, revocable y de un solo uso. El equipo comparte el enlace desde el panel. Las cuentas nuevas empiezan como colaboradoras pendientes. Aprobar una postulación registra la decisión en esa ficha. Para incorporar a la persona al equipo, genera una invitación desde **Personas**.

El editor permite preparar otras convocatorias con secciones, texto, opciones, enlaces y casillas. El primer formulario contiene las 20 preguntas del documento de convocatoria, incluidos los campos opcionales de LinkedIn, GitHub y portafolio. Las preguntas quedan fijas al publicarse para que las respuestas mantengan el contexto con el que se recogieron. Puedes cerrar y reabrir la recepción. El panel muestra métricas por estado, día y opciones de respuesta y permite buscar postulaciones por nombre o correo.

El propietario y los administradores pueden pulsar **Exportar respuestas (CSV)** o **Exportar respuestas (XLSX)** desde el detalle de una convocatoria publicada, abierta o cerrada. La descarga incluye todas las postulaciones y sus respuestas, con una columna por pregunta y columnas separadas para los enlaces. Incluye el estado, la fecha de envío en UTC y la autorización de análisis con IA. Para exportaciones Excel superiores a 32 MiB de XML, utiliza el CSV completo. Las exportaciones no cierran la convocatoria.

## MCP

Awasa ofrece un **único servidor MCP remoto** en `/mcp` (Streamable HTTP, herramientas de solo lectura), independiente del agente elegido. Todos los clientes usan el mismo RBAC y el consentimiento por ficha. Cada owner/admin activo puede conectar uno o varios asistentes con su propia cuenta y revocar sus conexiones desde **Integraciones MCP**.

### OAuth y nuevos clientes

Awasa admite descubrimiento OAuth, registro dinámico de clientes (DCR, una URI exacta para clientes convencionales y hasta seis para Gemini), Authorization Code con PKCE S256 y rotación de refresh tokens. No requiere claves de API de los proveedores ni un backend por marca.

- El propietario autoriza la URI de retorno exacta desde **Integraciones MCP → Destinos OAuth autorizados**, sin reiniciar o redesplegar el servicio. Los administradores pueden consultar los destinos y conectar sus clientes.
- También se mantiene `OAUTH_REDIRECT_URIS` (lista separada por comas) para las instalaciones existentes. Los destinos de esta variable son de solo lectura en el panel.
- Se permiten HTTPS y HTTP únicamente para los hosts loopback `localhost`, `127.0.0.1` o `[::1]`, con puerto explícito entre 1024 y 65535. No se permiten comodines, fragmentos, credenciales en la URI ni esquemas personalizados. Gemini puede habilitarse por el propietario desde el panel: solo se admiten los dominios oficiales de redirección de Google y las rutas de conectores personalizados vinculadas a un mismo identificador; después del registro se exige coincidencia exacta. Se admite OAuth público o client_secret_post con un secreto generado por DCR y almacenado como hash. Deshabilitar Gemini revoca sus conexiones automáticas y códigos pendientes, sin afectar otros clientes.
- Retirar un destino gestionado en el panel revoca las conexiones OAuth asociadas, invalida los códigos pendientes y bloquea futuros registros y renovaciones. No afecta a las claves personales ni a otros destinos.
- El consentimiento de Gemini termina con una página de transición sin caché y sin referencia hacia Google; así el relay OAuth puede redirigir a otro origen sin que Chromium bloquee la cadena de un formulario. No se deshabilita la CSP ni se amplía la lista de callbacks.
- El parámetro OAuth `state` es opaco, obligatorio y se devuelve exactamente como llegó (hasta 4 KiB URL-codificados, suficiente para los estados largos de Gemini); no se recorta ni modifica. El login y el consentimiento conservan la protección CSRF y PKCE.
- OAuth se completa con una cuenta Awasa activa y consentimiento explícito. El nombre declarado por el cliente no acredita su identidad: revisa el dominio de retorno en la pantalla de autorización. Para loopback, autoriza solo si tú iniciaste la conexión.

### ChatGPT, Claude y otros clientes MCP

El panel prioriza ChatGPT y Claude, permite habilitar Gemini en fase de pruebas y ofrece un prompt copiable para que cualquier agente técnico compatible prepare su configuración. El catálogo de guías es de presentación: no limita ni revoca los clientes existentes. Todos los clientes compatibles usan la misma URL HTTPS pública del VPS:

| Cliente | Conexión |
| --- | --- |
| ChatGPT web/escritorio | OAuth y registro dinámico. Autoriza la URL de retorno exacta que indique ChatGPT (por ejemplo `https://chatgpt.com/connector_platform_oauth_redirect` si es la que muestra). |
| Claude web/Desktop | Conector personalizado remoto, OAuth y registro automático (DCR). Autoriza la URI exacta que muestre el cliente. No selecciona identidad publicada (CIMD), que Awasa no implementa. |
| Gemini web/móvil | El propietario habilita el registro automático una vez. Los demás usuarios añaden la URL y aceptan OAuth, sin copiar URI de retorno ni proporcionar credenciales manualmente. Disponible según la elegibilidad de su cuenta de Google; integración en pruebas. |
| Otros | Cualquier cliente compatible con Streamable HTTP y OAuth público DCR/PKCE o un encabezado Authorization Bearer. |

La guía genérica sirve también para Claude Code, Antigravity y Cursor. **Referencias técnicas para administradores:**

Ejemplo Claude Code con OAuth (autoriza primero `http://localhost:8765/callback` desde el panel):

```sh
claude mcp add --transport http --callback-port 8765 awasa https://tu-dominio/mcp
```

En los clientes compatibles con encabezados HTTP, genera una clave personal de 30 días y guárdala de forma segura en el entorno local. Por ejemplo, con Claude Code:

```sh
claude mcp add --transport http awasa https://tu-dominio/mcp --header "Authorization: Bearer $SBG_MCP_TOKEN"
```

Para Antigravity, añade `{"mcpServers":{"awasa":{"serverUrl":"https://tu-dominio/mcp"}}}` a su configuración de MCP local. Los callbacks oficiales son `https://antigravity.google/oauth-callback` y `https://antigravity.google.com/oauth/callback`. Consulta su [documentación MCP](https://antigravity.google/docs/mcp/) para conectar agentes remotos.

La configuración de Cursor puede incluir una URL remota y, si usa una clave personal, un encabezado `Authorization` con una referencia a un secreto local. No guardes claves en código fuente ni en repositorios.

Consulta la [disponibilidad de conectores personalizados de Gemini](https://support.google.com/gemini/answer/17209137). Los callbacks OAuth de Gemini son distintos de Antigravity. Google puede enviar los seis destinos documentados en una solicitud de registro; Awasa vincula todos los destinos concretos al cliente y comprueba el callback exacto al autorizar y canjear el código. No se habilitan comodines.

La compatibilidad depende de las capacidades de cada versión del cliente. Awasa no implementa CIMD, client_secret_basic ni esquemas de retorno personalizados. Estas rutas no se habilitan automáticamente; usa DCR o Bearer cuando el cliente lo permita. Prueba cada asistente con el dominio de producción antes de usar datos reales.

Documentación: [MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), [Claude Code](https://code.claude.com/docs/en/mcp), [Claude remoto](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), [ChatGPT OAuth](https://developers.openai.com/apps-sdk/build/auth), [Cursor](https://cursor.com/docs/context/mcp).

### Consultas y rúbricas

| Herramienta | Datos |
| --- | --- |
| `list_forms` | Convocatorias publicadas y sus estados. |
| `form_metrics` | Totales, estados, últimos siete días y distribución por opción. |
| `search_applications` | Búsqueda por nombre, correo o respuestas autorizadas; incluye identificación y enlace autenticado a la ficha. |
| `read_applications` | Hasta seis fichas completas (nombre, correo, enlaces y respuestas) con consentimiento para IA. |
| `list_applications` | Fichas completas autorizadas, por cursor de hasta seis registros; repite con `after_id = next_cursor` hasta `more = false`. |

Ejemplo para un asistente: «En `core-team-upc`, compara a los postulantes autorizados con esta rúbrica: iniciativa, coordinación y disponibilidad. Justifica cada calificación con sus respuestas y dame los enlaces de las fichas para revisar».

Las postulaciones nuevas incluyen la autorización para el análisis con IA externa en la casilla obligatoria de tratamiento de datos. Los resultados agregados incluyen la convocatoria completa. El acceso a respuestas individuales requiere la autorización registrada en cada postulación y una cuenta owner/admin activa, validada por el backend en cada petición. Las exportaciones desde el dashboard incluyen todas las postulaciones para gestión interna; las realizadas desde ChatGPT solo pueden incluir las que autorizaron IA. No compartas los archivos con terceros sin autorización. Para exportar con ChatGPT, llama a `list_applications` hasta agotar el cursor y solicita la generación del CSV/XLSX. Las respuestas libres pueden contener información que el postulante haya escrito en el texto. Las herramientas MCP son de solo lectura y la decisión se registra en el portal.

## Código y pruebas

- `src/auth` centraliza sesiones, contraseñas y comprobaciones de acceso.
- `src/people` gestiona las invitaciones, los roles y las asignaciones.
- `src/recruiting` contiene el esquema configurable, la convocatoria inicial, las consultas y la revisión.
- `src/mcp` implementa las claves personales, OAuth y las herramientas de consulta.
- `src/views` contiene la interfaz React. Los componentes de shadcn/ui están en `src/views/ui`. El UI SDK de Vercel maneja las pestañas de conexión y los controles de búsqueda.
- `src/migrations` conserva las migraciones SQL que se aplican al arrancar.

Para ejecutar Playwright, levanta una instalación independiente con una base vacía y credenciales ficticias. La suite publica convocatorias, crea cuentas y guarda postulaciones, por lo que debe usar una base desechable. Configura `APP_ORIGIN`, `OWNER_EMAIL`, `OWNER_PASSWORD` y una `OAUTH_REDIRECT_URIS` de prueba como `https://example.test/sbg-callback` también en la terminal que lanza Playwright.

```sh
npm ci
npm run build
node --test test/*.test.js
npx playwright install chromium
npm run test:e2e
```

