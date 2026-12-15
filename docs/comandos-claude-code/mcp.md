# `/mcp`

> Fuente: [documentación oficial de Claude Code](https://code.claude.com/docs/en/commands), verificada el 15 de diciembre de 2026. Es un comando integrado de Claude Code, no de este plugin.

## Qué hace

Gestiona las conexiones a servidores MCP y su autenticación OAuth.

- Sin argumentos abre la lista interactiva de servidores.
- Con `reconnect`, `enable` o `disable` seguido del nombre de un servidor (o `all`) cambia el estado de la conexión sin abrir la lista.
- `reconnect all` reintenta todos los servidores que fallaron o necesitan autenticarse.
- En modo no interactivo (`claude -p`), `/mcp` sin argumentos imprime un resumen en texto del estado de los servidores.

## Cuándo usarlo

- Para comprobar si un servidor MCP (por ejemplo, el de HackerOne de `mcp/hackerone/`) está conectado.
- Para autenticarte con OAuth en un servidor.
- Para reconectar un servidor que se cayó, o desactivar uno que no usas.

## Sintaxis

```
/mcp [(reconnect|enable|disable) (<servidor>|all)]
```

## Ejemplos

```
> /mcp
> /mcp reconnect hackerone
> /mcp disable all
> /mcp reconnect all
```
