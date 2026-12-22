# Raziel Integration — 0.5.1

Módulo para Foundry VTT 14 + sistema D&D 5e 5.3.3. Recebe os talentos adquiridos no Raziel e cria as Features com efeitos e atividades nativas.

## Novidades da versão 0.5.1

- Sincronizar talentos que já estão na ficha ficou mais rápido: as Features são gravadas de uma vez só.

## Novidades da versão 0.5.0

- Os talentos vindos do Raziel ficam na seção "Características de Raziel", na aba Características da ficha.

## Novidades da versão 0.4.0

- A tradução dos talentos fica em `scripts/sync.js`; `scripts/main.js` cuida do painel e da comunicação.
- Corrigido: Passo Veloz e outros bônus de caminhada agora somam ao deslocamento (antes só valiam se fossem maiores que ele). Voo, escalada, natação e escavação concedidos mantêm o maior valor.
- Corrigido: Iniciativa, Percepção, testes de atributo, de perícia e de resistência usavam campos que não existem no D&D 5e 5.3.3.
- Novos benefícios: ataque e dano só físico ou só mágico, atributos específicos, resistências, imunidades, sentidos, telepatia, concentração, testes contra a morte e fórmulas (`min(@details.level, 30)`).
- Atividades: CD de talentos (8 + proficiência + Força ou Destreza), ataque à distância, dano com tipo à escolha, PV temporários, rolagem livre, usos por proficiência ou divididos entre atividades e condições aplicadas pelo cartão do chat.
- Sincronizar de novo preserva usos gastos, atividades criadas à mão e efeitos que o mestre desligou.
- Fórmulas inválidas não interrompem a sincronização: a atividade fica de fora e o relatório diz qual foi.

## Escopo

- Importa snapshot JSON completo exportado pelo Raziel.
- Permite selecionar manualmente um Actor do tipo `character`.
- Cria uma Feature (`Item` do tipo `feat`) para cada talento comum adquirido.
- Atualiza a Feature existente usando o ID do talento no Raziel.
- Remove Features gerenciadas pelo módulo quando o talento não aparece mais no snapshot completo.
- Não importa Supremas e não altera Items que não tenham a flag de gerenciamento do Raziel.

## Instalação / atualização

1. Feche o Foundry.
2. Substitua a pasta antiga `Data/modules/raziel-integration` pela pasta `raziel-integration` desta versão.
3. Reinicie o Foundry e confirme a versão 0.5.1 em Gerenciar Módulos.
4. Como GM, abra Configurações > Raziel Integration > Abrir painel.
5. Importe o JSON atualizado e sincronize primeiro em uma cópia do Actor.

## Segurança e limitações

- Apenas GM pode abrir e executar a sincronização.
- O JSON deve conter `completeSnapshot: true`.
- Features manuais e Features de outros módulos são preservadas.
- Vantagens situacionais e regras narrativas não têm equivalente automático no D&D 5e: ficam no texto da Feature e aparecem como "só em texto" no relatório.
- O alcance longo de ataques à distância é escrito no cartão, porque as atividades só guardam um alcance.
- A sincronização direta é feita por solicitação remota confirmada pelo GM; a importação JSON manual permanece como contingência temporária.
- Testar primeiro em uma cópia do Actor/mundo.

## Atividades nativas (0.3.0)

O módulo lê `talents[].activities` do JSON do Raziel e cria atividades no objeto
`system.activities` da Feature. Tipos tratados: `attack`, `save`, `damage`,
`heal` e `utility`. Os IDs são derivados dos identificadores estáveis do Raziel.
Na sincronização, atividades próprias do usuário são preservadas; somente as
atividades marcadas como gerenciadas pelo Raziel são substituídas.

As medidas recebidas são mantidas sem conversão. Os valores e unidades de
alcance e área são enviados conforme o JSON. A forma como o D&D 5e interpreta
unidades depende do modelo de dados e das configurações de distância do sistema.

A descrição da Feature usa seções simples para descrição, benefícios passivos e
instruções de atividades, sem parágrafos HTML aninhados.

## Integração remota (0.3.0 — fundação)

O módulo agora oferece pareamento com o Supabase e mantém uma conexão de saída
enquanto o GM estiver no mundo. Não é necessário abrir portas no roteador nem
expor o Foundry à internet.

1. Configure no painel do módulo a URL do projeto Supabase e a chave anon/public.
2. No Raziel, o administrador gera um código de pareamento (validade de 5 minutos).
3. Informe o código no painel do módulo e pareie a instalação.
4. O módulo consulta a Edge Function `raziel-foundry-bridge` a cada 10 segundos.
5. A conexão é considerada ativa quando a última comunicação ocorreu nos últimos
   45 segundos.

A ficha de destino é a registrada na integração ou, na falta dela, a que vem no
pacote do site. O pareamento armazena a instalação e a credencial
secreta do módulo em configuração por usuário GM. A chave `service_role` nunca deve
ser inserida no Foundry ou no navegador.

A sincronização remota com confirmação do GM é preparada pelo fluxo de
solicitações no Supabase. A importação JSON manual permanece temporariamente
disponível durante a validação da comunicação direta.

## Deploy Supabase

- Execute `supabase/migrations/202611160002_foundry_remote_integration.sql`.
- Publique a Edge Function `raziel-foundry-bridge`.
- Configure os segredos padrão do projeto Supabase (`SUPABASE_URL`,
  `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY`) no ambiente da função.
- O módulo usa somente URL e chave anon/public no painel; o token pareado é
  entregue uma única vez e fica armazenado nas configurações do mundo.

A confirmação remota e o retorno de status devem ser testados em um mundo de
teste antes de usar o personagem principal.


## Ajuste de interface (0.3.1)

- O painel agora permite rolagem vertical pelo conteúdo da janela, usando a roda do mouse ou a barra de rolagem. Nenhuma rotina de importação, pareamento ou sincronização foi alterada.


## Importação manual flexível (0.3.2)

Na importação manual de JSON, o GM pode selecionar qualquer Actor do tipo
`character` no mundo atual. O nome e o UUID registrados no JSON são ignorados
para determinar o destino; os dados são aplicados ao Actor selecionado. A
validação do formato do snapshot, da origem Raziel, da versão do schema, dos
IDs dos talentos e da marcação de snapshot completo permanece ativa.

A sincronização remota não foi flexibilizada: continua resolvendo o Actor pelo
UUID associado à instalação e validando o destino antes de aplicar alterações.


## Versão 0.3.3

- As Features gerenciadas pelo Raziel recebem o requisito nativo `Desbloqueado pelo Raziel`.
- O requisito também é atualizado em Features já existentes durante a reconciliação.
- Nenhuma alteração no pareamento, sincronização remota, importação manual, atividades ou efeitos.
