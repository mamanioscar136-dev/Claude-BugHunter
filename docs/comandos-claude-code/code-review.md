# `/code-review`

> Fuente: [documentación oficial de Claude Code](https://code.claude.com/docs/en/commands), verificada el 15 de diciembre de 2026. Es un comando integrado de Claude Code, no de este plugin.

Alias: `/review`. Es una [skill incluida](https://code.claude.com/docs/en/skills#bundled-skills) en Claude Code.

## Qué hace

Revisa el diff actual, o el número de PR, rama o ruta que le pases, en busca de **bugs de corrección**.

- **Nivel de esfuerzo** (`low`, `medium`, `high`, `xhigh`, `max`): `low` informa solo de lo que tiene más confianza (menos falsos positivos); de `medium` a `max` la cobertura se amplía. Si no escribes un nivel, reutiliza el último que escribiste.
- **`ultra`**: lanza una revisión profunda en la nube.
- **`--fix`**: Claude aplica las correcciones al terminar la revisión.
- **`--comment`**: publica los hallazgos en el PR de GitHub o en el merge request de GitLab.
- **`--max-findings n|all|default`**: cambia el número máximo de hallazgos.
- **`--include-nits`** y **`--include-pre-existing`**: muestran los detalles menores y los bugs previos que algunas configuraciones ocultan por defecto.

No busca mejoras de estilo; para eso está [`/simplify`](simplify.md).

## Cuándo usarlo

- Antes de hacer commit o abrir un pull request.
- Para revisar el PR de otra persona por su número.

## Sintaxis

```
/code-review [low|medium|high|xhigh|max|ultra] [--fix] [--comment] [--max-findings n|all|default] [pr#|rama|ruta]
```

## Ejemplos

```
> /code-review
> /code-review high scripts/cbh.py
> /code-review medium --comment 42
> /code-review low --fix
```

Más detalles en [Review locally with `/code-review`](https://code.claude.com/docs/en/code-review-local).
