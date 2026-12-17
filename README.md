# EduNotas — Gestão Escolar (versão 3.0)
Complexo Escolar Privado Triunfo — Luanda

Plataforma web responsiva (computador, tablet e telemóvel) para gerir alunos, turmas, disciplinas, professores, notas trimestrais, mini-pautas e pauta geral.

## Novidades da versão 3.0
- **Mini-pauta no modelo oficial** (cabeçalho República de Angola / Governo Provincial de Luanda / Gabinete Provincial de Luanda / Complexo Escolar Privado Triunfo, "O Director — Mbengui Pedro", quadro MF/F, cores vermelho/azul, linhas alternadas), pronta a imprimir em A4 horizontal ou guardar em PDF.
- Mini-pauta do **1.º, 2.º e 3.º trimestre**, mini-pauta **anual** (3 trimestres + MFD + REC) e **pauta geral da turma** (todas as disciplinas) por trimestre ou final do ano.
- **Nível de aproveitamento** por turma e por disciplina (painel e rodapé das pautas).
- **Destaque do melhor aluno** (nas pautas e no painel), classificação e quadro de honra.
- **Níveis de acesso**: Administrador, Direcção (só leitura), Secretaria (alunos + pautas) e Professor (só as suas turmas/disciplinas).
- **Conta própria para cada professor**, com palavra-passe provisória que é obrigatoriamente trocada no 1.º acesso.
- Lançamento de notas **em lote** (Enter passa ao aluno seguinte), recurso (REC), abertura/fecho de trimestres.
- Importação de lista de alunos, edição/eliminação de registos, exportação das pautas para Excel (CSV).
- Definições da escola (cabeçalho, director, ano lectivo, nota mínima, negativas permitidas, brasão).
- Correcção: o `docker-compose` anterior não copiava a pasta `frontend` para o contentor.

## Regras de cálculo (iguais ao modelo)
- **MT** = (MAC + NPP + NPT) ÷ 3, com 2 casas decimais. Nota em branco conta como 0. Sem registo = "não avaliado".
- **MFD** = média dos 3 MT, arredondada às unidades. Só existe com os 3 trimestres lançados.
- **REC**: só para alunos com MFD abaixo da nota mínima; REC ≥ nota mínima aprova na disciplina.
- Aprovação: nota ≥ 10 (configurável). Na pauta geral, o aluno reprova se tiver mais negativas do que o permitido (por defeito 0 — configurável em *Definições*).
- Melhor aluno: maior média (empates mostram todos).

## 1. Executar no computador (Windows)
1. Instale e abra o Docker Desktop e extraia o ZIP.
2. No PowerShell, dentro da pasta `GESTAO_NOTAS_ESCOLAR`:
   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```
3. No `.env` altere obrigatoriamente `DB_PASSWORD`, `SESSION_SECRET`, `ADMIN_EMAIL` e `ADMIN_PASSWORD` (mín. 8 caracteres).
4. Execute:
   ```powershell
   docker compose -f docker-compose.yml -f docker-compose.local.yml up --build -d
   ```
5. Abra `http://localhost:3000` e entre com o utilizador/palavra-passe do `.env`.

Parar: `docker compose down`. **Não use `docker compose down -v`** se quiser manter os dados.

### Actualizar a partir da versão 2
Basta extrair esta versão e executar o mesmo comando com `--build`. A base de dados é migrada automaticamente e mantém alunos, notas, utilizadores e atribuições. O cabeçalho da escola fica já configurado para o Complexo Escolar Privado Triunfo.

## 2. Primeira configuração
1. **Definições da escola**: confirme cabeçalho, director, ano lectivo e carregue o brasão oficial (opcional).
2. **Turmas** (classe, turma, curso, opção) e **Disciplinas** (a sigla aparece na pauta geral).
3. **Alunos**: registe ou use *Importar lista* (um nome por linha, `Nome;M` ou `;F`).
4. **Utilizadores**: crie uma conta por professor e, em *Atribuir professor*, indique turma e disciplina.
5. O professor entra, define a sua palavra-passe, lança as notas e imprime a sua mini-pauta.
6. Direcção/Secretaria consultam e imprimem a pauta geral e o aproveitamento.

## 3. Publicar na Internet (VPS + domínio)
No servidor Linux com Docker: crie o `.env` com `COOKIE_SECURE=true` e `DOMAIN=seudominio.com`, aponte o DNS para o IP do servidor e execute:
`docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d`
O Caddy obtém o certificado HTTPS automaticamente (portas 80 e 443).

## Segurança
- Palavras-passe longas e únicas; `.env` nunca partilhado. HTTPS e backups regulares em produção.
- Bloqueio temporário após 8 logins falhados; sessões em cookie HTTP-only; palavra-passe provisória obrigatória a trocar.
- Todas as alterações de notas ficam registadas na tabela `grade_audit` (a consulta pela interface ainda não existe).
- Valide os procedimentos de protecção de dados de menores da instituição antes de usar dados reais.

## Limitações conhecidas
- O sistema trabalha com **um ano lectivo de cada vez**: ao iniciar novo ano, exporte/arquive as pautas do ano anterior antes de lançar novas notas.
- O Bootstrap é carregado por CDN (precisa de Internet no navegador).

## Estrutura
`backend/src/server.js` (API e permissões) · `reports.js` (pautas e aproveitamento) · `calc.js` (regras de cálculo) · `db.js` (esquema e migrações) · `backend/test/` (testes) · `frontend/` (interface).
