# `/context`

> Fuente: [documentación oficial de Claude Code](https://code.claude.com/docs/en/commands), verificada el 15 de diciembre de 2026. Es un comando integrado de Claude Code, no de este plugin.

## Qué hace

Muestra el uso actual del contexto como una cuadrícula de colores. Incluye sugerencias de optimización para herramientas que consumen mucho contexto, memoria inflada y avisos de capacidad.

Si la conversación supera la ventana de contexto, muestra cuánto te pasas del límite y qué comando libera espacio. En el modo de pantalla completa, el desglose por elemento aparece contraído para que la cuadrícula siga visible; pasa `all` para expandirlo.

## Cuándo usarlo

- Cuando las respuestas se vuelven lentas o Claude parece olvidar cosas.
- Para saber cuánto ocupan las skills, los servidores MCP y el `CLAUDE.md`.
- Antes de decidir si hace falta `/compact`.

## Sintaxis

```
/context [all]
```

## Ejemplos

```
> /context
> /context all
```
