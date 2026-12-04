/* engine.js — lexer, recursive-descent parser, evaluator and derivation builder
   Grammar (as in the report):        LL(1) form used by the parser:
     E → E + T | E − T | T              E → T { (+ | −) T }
     T → T * F | T / F | F              T → F { (* | /) F }
     F → P ^ F | P                      F → P [ ^ F ]
     P → ( E ) | − P | num              P → ( E ) | − P | num            */
(function (g) {
  'use strict';

  class CalcError extends Error {
    constructor(type, message, pos, hint) {
      super(message);
      this.type = type; this.pos = pos; this.hint = hint || '';
    }
  }

  const ALIAS = { '−': '-', '–': '-', '×': '*', '÷': '/' };
  const SYM = { '+': '+', '-': '−', '*': '×', '/': '÷', '^': '^' };

  function fmt(x) {
    if (!isFinite(x)) return String(x);
    if (Number.isInteger(x)) return String(x);
    return String(+x.toPrecision(12));
  }

  /* ---------- Module 1a: lexical analysis ---------- */
  function lex(src) {
    const toks = [];
    let i = 0;
    while (i < src.length) {
      const raw = src[i];
      const c = ALIAS[raw] || raw;
      if (c === ' ' || c === '\t' || c === '\n') { i++; continue; }
      if (/[0-9.]/.test(c)) {
        const s = i; let dots = 0;
        while (i < src.length && /[0-9.]/.test(src[i])) { if (src[i] === '.') dots++; i++; }
        const text = src.slice(s, i);
        if (dots > 1 || text === '.') {
          throw new CalcError('LexError', `Malformed number "${text}"`, s,
            'A number can contain at most one decimal point and at least one digit.');
        }
        toks.push({ type: 'NUM', value: parseFloat(text), text, pos: s });
        continue;
      }
      if ('+-*/^'.includes(c)) { toks.push({ type: 'OP', value: c, text: raw, pos: i }); i++; continue; }
      if (c === '(') { toks.push({ type: 'LPAREN', text: '(', pos: i }); i++; continue; }
      if (c === ')') { toks.push({ type: 'RPAREN', text: ')', pos: i }); i++; continue; }
      throw new CalcError('LexError', `Unknown symbol "${raw}"`, i,
        'Only digits, a decimal point, + − * / ^ and brackets are allowed.');
    }
    toks.push({ type: 'EOF', text: 'end of input', pos: src.length });
    return toks;
  }

  /* ---------- Module 1b: syntax analysis (recursive descent, LL(1)) ---------- */
  function parse(tokens) {
    let k = 0, depth = 0, nextId = 0;
    const trace = [];
    const peek = () => tokens[k];
    const advance = () => tokens[k++];
    const isOp = o => peek().type === 'OP' && peek().value === o;
    const log = (text, kind) => trace.push({ depth, text, kind: kind || 'call' });
    const node = o => (o.id = nextId++, o);
    const bin = (op, left, right) => node({ kind: 'bin', op: op.value, left, right, pos: op.pos });
    const fail = (msg, tok, hint) => {
      const e = new CalcError('SyntaxError', msg, tok.pos, hint); e.trace = trace; throw e;
    };

    function call(name, rule, fn) {
      log(`${name}()   ${rule}   lookahead: ${peek().text}`);
      depth++; const r = fn(); depth--; return r;
    }

    function parseE() {
      return call('parseE', 'E → T { (+|−) T }', () => {
        let n = parseT();
        while (isOp('+') || isOp('-')) {
          const op = advance(); log(`match "${op.text}"`, 'match');
          n = bin(op, n, parseT());
        }
        return n;
      });
    }
    function parseT() {
      return call('parseT', 'T → F { (*|/) F }', () => {
        let n = parseF();
        while (isOp('*') || isOp('/')) {
          const op = advance(); log(`match "${op.text}"`, 'match');
          n = bin(op, n, parseF());
        }
        return n;
      });
    }
    function parseF() {
      return call('parseF', 'F → P [ ^ F ]', () => {
        const base = parseP();
        if (isOp('^')) {
          const op = advance(); log(`match "^"`, 'match');
          return bin(op, base, parseF());           // right-recursive ⇒ right-associative
        }
        return base;
      });
    }
    function parseP() {
      return call('parseP', 'P → ( E ) | − P | num', () => {
        const t = peek();
        if (t.type === 'NUM') {
          advance(); log(`match num ${t.text}`, 'match');
          return node({ kind: 'num', value: t.value, text: t.text, pos: t.pos });
        }
        if (t.type === 'OP' && t.value === '-') {
          advance(); log(`match unary "−"`, 'match');
          return node({ kind: 'neg', operand: parseP(), pos: t.pos });
        }
        if (t.type === 'LPAREN') {
          advance(); log(`match "("`, 'match');
          const e = parseE();
          if (peek().type !== 'RPAREN') {
            fail(`Expected ")" to close the "(" at position ${t.pos}`, peek(),
              'Every opening bracket needs a matching closing bracket.');
          }
          advance(); log(`match ")"`, 'match');
          e.paren = (e.paren || 0) + 1;
          return e;
        }
        if (t.type === 'EOF') {
          fail(k === 0 ? 'The expression is empty' : 'Unexpected end of input: an operand is missing', t,
            k === 0 ? 'Type a number or an expression such as 2 + 3.' : 'Add a number or a bracketed expression at the end.');
        }
        if (t.type === 'RPAREN') fail('Unexpected ")" where a number was expected', t,
          'A bracket pair cannot be empty, and ")" cannot follow an operator.');
        fail(`Missing operand before "${t.text}"`, t, 'Two operators cannot stand next to each other (except a unary minus).');
      });
    }

    const ast = parseE();
    const t = peek();
    if (t.type !== 'EOF') {
      if (t.type === 'RPAREN') fail('Unmatched ")"', t, 'Remove this bracket or add a matching "(" before it.');
      fail(`Missing operator before "${t.text}"`, t, 'Put an operator such as + or * between the two operands.');
    }
    return { ast, trace };
  }

  /* ---------- Module 2: evaluation (post-order) ---------- */
  function evaluate(ast) {
    const steps = [];
    const show = v => (v < 0 ? `(${fmt(v)})` : fmt(v));
    function ev(n) {
      if (n.kind === 'num') return n.value;
      if (n.kind === 'neg') {
        const v = ev(n.operand), r = -v;
        steps.push({ node: n, expr: `−${show(v)}`, value: r });
        return r;
      }
      const l = ev(n.left), r = ev(n.right);
      let v;
      switch (n.op) {
        case '+': v = l + r; break;
        case '-': v = l - r; break;
        case '*': v = l * r; break;
        case '/':
          if (r === 0) { const e = new CalcError('MathError', 'Division by zero', n.pos, 'The right-hand side of this "/" evaluates to 0.'); e.steps = steps; throw e; }
          v = l / r; break;
        case '^': v = Math.pow(l, r); break;
      }
      if (!isFinite(v)) {
        const e = new CalcError('MathError', isNaN(v) ? 'The result is not a real number' : 'The result is too large', n.pos,
          isNaN(v) ? 'A negative base with a fractional exponent has no real value.' : 'Try smaller numbers.');
        e.steps = steps; throw e;
      }
      steps.push({ node: n, expr: `${show(l)} ${SYM[n.op]} ${show(r)}`, value: v });
      return v;
    }
    return { value: ev(ast), steps };
  }

  /* Fully bracketed form: shows how precedence and associativity grouped the input */
  function toInfix(n) {
    if (n.kind === 'num') return n.text;
    if (n.kind === 'neg') return `−${toInfix(n.operand)}`;
    return `(${toInfix(n.left)} ${SYM[n.op]} ${toInfix(n.right)})`;
  }

  /* Leftmost derivation in the original (left-recursive) grammar, rebuilt from the AST */
  function derive(ast) {
    const atom = n => n.paren > 0;
    const strip = n => Object.assign({}, n, { paren: n.paren - 1 });
    const expand = {
      E: n => !atom(n) && n.kind === 'bin' && (n.op === '+' || n.op === '-') ? [['E', n.left], [SYM[n.op]], ['T', n.right]] : [['T', n]],
      T: n => !atom(n) && n.kind === 'bin' && (n.op === '*' || n.op === '/') ? [['T', n.left], [SYM[n.op]], ['F', n.right]] : [['F', n]],
      F: n => !atom(n) && n.kind === 'bin' && n.op === '^' ? [['P', n.left], ['^'], ['F', n.right]] : [['P', n]],
      P: n => atom(n) ? [['('], ['E', strip(n)], [')']]
        : n.kind === 'num' ? [[n.text]]
        : n.kind === 'neg' ? [['−'], ['P', n.operand]]
        : [['('], ['E', n], [')']]
    };
    let form = [['E', ast]];
    const lines = [{ rule: 'start', form: 'E' }];
    for (let guard = 0; guard < 2000; guard++) {
      const i = form.findIndex(x => x.length === 2);
      if (i < 0) break;
      const [nt, n] = form[i];
      const rhs = expand[nt](n);
      form = form.slice(0, i).concat(rhs, form.slice(i + 1));
      const rhsText = rhs.map(x => (x.length === 2 ? x[0] : (/^[0-9.]+$/.test(x[0]) ? 'num' : x[0]))).join(' ');
      lines.push({ rule: `${nt} → ${rhsText}`, form: form.map(x => x[0]).join(' ') });
    }
    return lines;
  }

  function run(src) {
    const res = { ok: false, src, tokens: [], ast: null, trace: [], steps: [] };
    try {
      res.tokens = lex(src);
      const p = parse(res.tokens);
      res.ast = p.ast; res.trace = p.trace;
      const e = evaluate(p.ast);
      res.value = e.value; res.steps = e.steps; res.ok = true;
    } catch (err) {
      if (!(err instanceof CalcError)) throw err;
      res.error = err;
      if (err.trace) res.trace = err.trace;
      if (err.steps) res.steps = err.steps;
    }
    return res;
  }

  g.Engine = { CalcError, lex, parse, evaluate, toInfix, derive, run, fmt, SYM };
})(window);
