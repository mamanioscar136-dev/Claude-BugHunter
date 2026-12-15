# `/skills`

> Fuente: [documentación oficial de Claude Code](https://code.claude.com/docs/en/commands), verificada el 15 de diciembre de 2026. Es un comando integrado de Claude Code, no de este plugin.

## Qué hace

Lista las [skills](https://code.claude.com/docs/en/skills) disponibles en la sesión. En la lista puedes:

- Escribir para filtrar por nombre, descripción u origen.
- Pulsar `t` para ordenar por número de tokens.
- Pulsar `Espacio` o `Enter` para cambiar la visibilidad de una skill para Claude y para el menú `/`.
- Pulsar `Esc` para guardar y cerrar.

No puedes cambiar la visibilidad de las skills de plugins, de las que tienen `disable-model-invocation: true` en su frontmatter, ni de las que tienen una entrada `skillOverrides` en la configuración gestionada o en la opción `--settings`.

## Cuándo usarlo

- Para comprobar qué skills se cargaron (por ejemplo, las 84 de este plugin).
- Para ver qué skills ocupan más contexto y ocultar las que no necesitas.

## Sintaxis

```
/skills
```

## Ejemplo

```
> /skills
```

Escribe `hunt` para filtrar las skills de caza de vulnerabilidades y pulsa `t` para ver cuáles pesan más en tokens.
