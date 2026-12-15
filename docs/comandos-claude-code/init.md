# `/init`

> Fuente: [documentación oficial de Claude Code](https://code.claude.com/docs/en/commands), verificada el 15 de diciembre de 2026. Es un comando integrado de Claude Code, no de este plugin.

## Qué hace

Inicializa el proyecto creando un archivo `CLAUDE.md` con una guía del código: cómo está organizado, cómo se compila y se prueba, y las convenciones que Claude debe seguir. Claude lee ese archivo al empezar cada sesión.

Si `/init` encuentra configuración de OpenAI Codex o de Google Gemini CLI, ofrece importarla con `/import`.

Con la variable de entorno `CLAUDE_CODE_NEW_INIT=1`, `/init` usa un flujo interactivo que además te guía por skills, hooks y archivos de memoria personales.

## Cuándo usarlo

- Al empezar a trabajar con Claude Code en un repositorio que todavía no tiene `CLAUDE.md`.
- Para regenerar o ampliar un `CLAUDE.md` que ha quedado desactualizado.

## Sintaxis

```
/init
```

## Ejemplo

```
> /init
```

Claude analiza el repositorio y propone un `CLAUDE.md` en la raíz. Revísalo y añade lo que Claude no puede deducir del código (por ejemplo, "nunca ejecutes los escáneres contra objetivos fuera del alcance").

Para el flujo interactivo:

```bash
CLAUDE_CODE_NEW_INIT=1 claude
# y dentro de la sesión:
> /init
```
