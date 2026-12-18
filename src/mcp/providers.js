// Presentation only: all providers use the same MCP endpoint and auth policy.
// A new client needs an approved callback (OAuth) or personal Bearer token,
// not new MCP handlers or a provider-specific authentication backend.
export function connectionProviders(endpoint) {
  return [
    {
      id: 'claude', name: 'Claude Code', steps: [
        'Pide al propietario autorizar http://localhost:8765/callback (o el puerto exacto que vayas a usar).',
        'Añade el servidor y completa el inicio de sesión desde /mcp.',
      ],
      example: 'claude mcp add --transport http --callback-port 8765 awasa ' + endpoint,
      alternative: 'Para conectarte con una clave personal, guárdala en SBG_MCP_TOKEN y ejecuta:',
      alternateExample: 'claude mcp add --transport http awasa ' + endpoint + ' --header "Authorization: Bearer $SBG_MCP_TOKEN"',
      docs: 'https://code.claude.com/docs/en/mcp',
    },
    {
      id: 'chatgpt', name: 'ChatGPT', steps: [
        'En las apps de ChatGPT, crea una conexión MCP con la URL del panel y selecciona OAuth.',
        'Pide al propietario autorizar la URI de retorno exacta que indique ChatGPT. Si ya está autorizada, no hace falta modificarla.',
        'Inicia sesión con tu cuenta de Awasa y autoriza la conexión.',
      ],
      docs: 'https://developers.openai.com/apps-sdk/build/auth',
    },
    {
      id: 'claude-web', name: 'Claude', steps: [
        'En Claude, añade un conector personalizado remoto con la URL del panel.',
        'Selecciona OAuth con registro automático (DCR), no identidad publicada (CIMD).',
        'Pide al propietario autorizar la URI de retorno exacta que indique Claude. Inicia sesión con tu cuenta de Awasa.',
      ],
      docs: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
    },
    {
      id: 'cursor', name: 'Cursor', steps: [
        'Añade esta configuración a tus servidores MCP de usuario (mcp.json). Conecta mediante Streamable HTTP.',
        'Si el cliente solicita OAuth, pide al propietario autorizar la URI exacta que muestre; después inicia sesión.',
      ],
      example: JSON.stringify({ mcpServers: { awasa: { url: endpoint } } }, null, 2),
      alternative: 'Si tu versión admite encabezados, puedes usar una clave personal en la variable SBG_MCP_TOKEN:',
      alternateExample: JSON.stringify({ mcpServers: { awasa: { url: endpoint, headers: { Authorization: 'Bearer ${env:SBG_MCP_TOKEN}' } } } }, null, 2),
      docs: 'https://cursor.com/docs/context/mcp',
    },
    {
      id: 'other', name: 'Otros clientes', steps: [
        'Busca la configuración de servidores MCP remotos de tu agente y usa la URL del panel con transporte Streamable HTTP.',
        'Si admite OAuth público con PKCE y registro dinámico (DCR), solicita la autorización de su URI de retorno exacta.',
        'Si admite encabezados HTTP, usa una clave personal de tu propia cuenta. No compartas la clave ni la guardes en un repositorio.',
      ],
      example: 'Authorization: Bearer <TU_CLAVE_PERSONAL>',
    },
  ];
}
