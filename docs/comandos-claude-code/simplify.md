# `/simplify`

> Fuente: [documentación oficial de Claude Code](https://code.claude.com/docs/en/commands), verificada el 15 de diciembre de 2026. Es un comando integrado de Claude Code, no de este plugin.

Es una [skill incluida](https://code.claude.com/docs/en/skills#bundled-skills) en Claude Code.

## Qué hace

Revisa el código cambiado buscando oportunidades de limpieza y **aplica las correcciones**. Lanza cuatro [agentes](https://code.claude.com/docs/en/sub-agents) de revisión en paralelo, que cubren:

1. Reutilización de funciones auxiliares que ya existen.
2. Simplificación.
3. Eficiencia.
4. Si el cambio está al nivel de abstracción correcto.

No busca bugs de corrección; para eso usa [`/code-review`](code-review.md).

## Cuándo usarlo

- Después de que un cambio funcione, para dejarlo más limpio antes del commit.
- Cuando sospechas que el código nuevo duplica algo que ya existe en el repositorio.

## Sintaxis

```
/simplify [objetivo]
```

El objetivo opcional puede ser una ruta o una referencia a un PR.

## Ejemplos

```
> /simplify
> /simplify cbh/
```
