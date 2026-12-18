// Presentation only: all providers use the same MCP endpoint and auth policy.
// A new client needs an approved callback (OAuth) or personal Bearer token,
// not new MCP handlers or a provider-specific authentication backend.
export function connectionProviders(endpoint) {
  return [
    {
      id: 'chatgpt', name: 'ChatGPT', surface: 'Web y escritorio · OAuth', steps: [
        'En las apps de ChatGPT, crea una conexión MCP con la URL del panel y selecciona OAuth.',
        'Si el destino OAuth ya está autorizado, inicia sesión con tu cuenta de Awasa y concede el acceso. No necesitas registrarlo nuevamente.',
      ],
      docs: 'https://developers.openai.com/apps-sdk/build/auth',
    },
    {
      id: 'claude-web', name: 'Claude', surface: 'Web y escritorio · OAuth', steps: [
        'En Claude, añade un conector personalizado remoto con la URL del panel.',
        'Selecciona OAuth con registro automático (DCR), no identidad publicada (CIMD).',
        'Si el destino OAuth ya está autorizado, inicia sesión con tu cuenta de Awasa y concede el acceso. No necesitas registrarlo nuevamente.',
      ],
      docs: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
    },
    {
      id: 'gemini', name: 'Gemini', surface: 'Web y móvil · Disponibilidad limitada',
      note: 'Google limita los conectores MCP personalizados a cuentas personales en EE. UU., mayores de 18 años y en inglés. La conexión con Awasa aún no está validada; no forma parte del piloto en Perú.',
      docs: 'https://support.google.com/gemini/answer/17209137',
    },
    {
      id: 'other', name: 'Otros clientes', surface: 'MCP remoto compatible', steps: [
        'Si usas Claude Code, Cursor CLI, Antigravity u otro agente técnico, copia este prompt y pégalo en tu agente para que prepare la conexión.',
        'Si tu cliente no puede configurarse solo, utiliza su documentación de MCP remoto.',
      ],
      prompt: [
        'Configura Awasa como servidor MCP remoto en el cliente que estoy utilizando.',
        'Nombre: awasa. URL: ' + endpoint + ' (transporte Streamable HTTP).',
        'Detecta el cliente, su versión y el sistema operativo. Consulta su documentación oficial y prepara la configuración de usuario sin borrar otras integraciones. Muéstrame qué cambiarás y pide mi confirmación antes de aplicarlo.',
        'Prefiere OAuth con registro dinámico (DCR) y PKCE S256. Si la URI de retorno exacta no está autorizada, indícame cuál debo solicitar al propietario de Awasa. No intentes saltarte esa validación.',
        'Si OAuth no es compatible pero el cliente admite Authorization: Bearer, explícame cómo generar una clave personal en Awasa y guardarla como secreto local. No la solicites en el chat, ni la imprimas, ni la guardes en archivos del repositorio.',
        'Guíame para iniciar sesión con mi propia cuenta de Awasa, y verifica la conexión enumerando únicamente las herramientas MCP (tools/list), sin recuperar datos de postulantes. Si el cliente no es compatible, explícamelo en lugar de inventar una configuración.',
      ].join('\n\n'),
    },
  ];
}
