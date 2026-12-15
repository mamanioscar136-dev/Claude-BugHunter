# `/agents`

> Fuente: [documentación oficial de Claude Code](https://code.claude.com/docs/en/commands), verificada el 15 de diciembre de 2026. Es un comando integrado de Claude Code, no de este plugin.

## Qué hace

Muestra un recordatorio de cómo crear o gestionar [subagentes](https://code.claude.com/docs/en/sub-agents): pídeselo a Claude en lenguaje natural, o edita directamente los archivos en `.claude/agents/` (del proyecto) o `~/.claude/agents/` (personales).

En la versión v2.1.197 y anteriores, `/agents` abría una interfaz interactiva para crear y gestionar subagentes. Las versiones actuales ya no la abren.

## Cuándo usarlo

- Cuando no recuerdas dónde se guardan los subagentes o cómo crearlos.
- Antes de crear un subagente especializado (por ejemplo, un revisor de informes) para el proyecto.

## Sintaxis

```
/agents
```

## Ejemplo

```
> /agents
```

Después, pide el subagente directamente:

```
> Crea un subagente de proyecto llamado "revisor-informes" que revise los informes de bugs antes de enviarlos.
```

Claude crea el archivo en `.claude/agents/revisor-informes.md`.
