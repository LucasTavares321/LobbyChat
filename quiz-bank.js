// The first option is the answer in the private bank. Options are shuffled per match.
const rows = {
 easy: [
 ['Minecraft','Qual criatura explode ao se aproximar do jogador?','Creeper','Zumbi','Esqueleto','Aldeão'],
 ['Minecraft','Qual ferramenta é usada para minerar pedra com eficiência?','Picareta','Enxada','Tesoura','Vara de pesca'],
 ['Nintendo','Qual personagem é irmão do Mario?','Luigi','Bowser','Kirby','Yoshi'],
 ['Pokémon','De que tipo é o Pikachu?','Elétrico','Água','Fogo','Planta'],
 ['Sonic','Qual animal inspirou o Sonic?','Ouriço','Raposa','Gato','Coelho'],
 ['League of Legends','Qual estrutura principal precisa ser destruída para vencer em Summoner’s Rift?','Nexus','Barão','Dragão','Aronguejo'],
 ['Fortnite','Qual perigo reduz a área segura no Battle Royale?','Tempestade','Lava','Nevasca','Terremoto'],
 ['Rocket League','Qual esporte inspira o modo clássico?','Futebol','Basquete','Tênis','Beisebol'],
 ['Among Us','Qual papel tenta sabotar e eliminar os tripulantes?','Impostor','Engenheiro','Cientista','Guardião'],
 ['The Legend of Zelda','Qual é o nome do herói geralmente controlado pelo jogador?','Link','Zelda','Ganondorf','Tingle'],
 ['Minecraft','Qual material é necessário para construir a moldura de um portal do Nether?','Obsidiana','Madeira','Areia','Lã'],
 ['Nintendo','Qual personagem rosa costuma copiar habilidades ao engolir inimigos?','Kirby','Peach','Toad','Donkey Kong'],
 ['Geral','O que significa a sigla NPC?','Personagem não jogável','Novo personagem criado','Nível por combate','Nome público de conta'],
 ['Geral','Qual gênero costuma colocar muitos jogadores disputando até restar um vencedor ou equipe?','Battle royale','Puzzle','Simulador de fazenda','Ritmo'],
 ['Valorant','Qual dispositivo os atacantes tentam plantar?','Spike','Nexus','Cubo','Totem']
 ],
 medium: [
 ['Minecraft','Qual item permite planar após ser equipado no espaço do peitoral?','Élitros','Escudo','Tridente','Bússola'],
 ['Minecraft','Qual dimensão abriga o Ender Dragon?','End','Nether','Overworld','Deep Dark'],
 ['League of Legends','Qual campeão é conhecido como a Raposa de Nove Caudas?','Ahri','Lux','Ashe','Jinx'],
 ['League of Legends','Qual recurso é usado para comprar itens durante a partida?','Ouro','Essência azul','RP','Experiência'],
 ['Valorant','Qual agente é associado a uma torre automática?','Killjoy','Jett','Sage','Phoenix'],
 ['Valorant','Qual agente pode criar uma parede de gelo?','Sage','Raze','Reyna','Omen'],
 ['Counter-Strike','Qual arma é um rifle de precisão conhecido por eliminar com um tiro no torso sem atravessar obstáculos?','AWP','P90','MP9','Glock-18'],
 ['Pokémon','Qual destes tipos é super eficaz contra o tipo Fogo?','Água','Planta','Gelo','Inseto'],
 ['Portal','Qual empresa fictícia criou as instalações de testes?','Aperture Science','Black Mesa','Umbrella','Abstergo'],
 ['The Elder Scrolls','Qual região dá nome ao quinto jogo principal?','Skyrim','Morrowind','Cyrodiil','High Rock'],
 ['GTA','Qual cidade fictícia é o cenário principal de GTA V?','Los Santos','Vice City','Liberty City','San Fierro'],
 ['Hollow Knight','Qual é o nome do reino explorado no jogo?','Hallownest','Hyrule','Lordran','Rapture'],
 ['Stardew Valley','Qual é o nome da cidade próxima à fazenda?','Vila Pelicanos','Vila Carvalho','Vila Girassol','Vila Cristal'],
 ['Terraria','Qual chefe inicia o Hardmode ao ser derrotado?','Parede de Carne','Olho de Cthulhu','Rei Slime','Skeletron'],
 ['Overwatch','Qual heroína usa a habilidade de voltar no tempo chamada Recall?','Tracer','Mercy','D.Va','Mei']
 ],
 hard: [
 ['Dark Souls','Qual é o nome da cidade dos deuses visitada no primeiro Dark Souls?','Anor Londo','Majula','Yharnam','Boletaria'],
 ['Bloodborne','Qual é o nome da cidade principal do jogo?','Yharnam','Lordran','Drangleic','Rapture'],
 ['BioShock','Qual é o nome da cidade submarina do primeiro jogo?','Rapture','Columbia','Dunwall','Midgar'],
 ['Final Fantasy','Qual cidade abriga a sede da Shinra em Final Fantasy VII?','Midgar','Zanarkand','Balamb','Alexandria'],
 ['Minecraft','Qual é o nível mínimo de picareta necessário para obter obsidiana ao minerá-la?','Diamante','Ferro','Pedra','Madeira'],
 ['Minecraft','Qual efeito permite respirar debaixo d’água sem consumir a barra de ar?','Respiração aquática','Visão noturna','Queda lenta','Resistência ao fogo'],
 ['League of Legends','Qual campeão usa o recurso Ferocidade?','Rengar','Garen','Yasuo','Vladimir'],
 ['League of Legends','Qual campeão tem a habilidade suprema Requiem?','Karthus','Thresh','Veigar','Mordekaiser'],
 ['Portal','Qual é o nome da inteligência artificial antagonista do primeiro Portal?','GLaDOS','SHODAN','Cortana','EDI'],
 ['Half-Life','Qual é a profissão de Gordon Freeman antes do incidente em Black Mesa?','Físico teórico','Médico','Piloto','Jornalista'],
 ['Metal Gear','Qual é o nome verdadeiro de Solid Snake?','David','John','Jack','Eli'],
 ['The Legend of Zelda','Qual é o nome da espada conhecida em inglês como Master Sword?','Espada Mestra','Espada Biggoron','Espada Kokiri','Espada de Madeira'],
 ['Hollow Knight','Qual recurso é gasto para lançar feitiços e recuperar máscaras com Foco?','Alma','Geo','Essência onírica','Sangue'],
 ['Resident Evil','Qual corporação está ligada ao desenvolvimento do T-vírus na série original?','Umbrella','Shinra','Vault-Tec','Arasaka'],
 ['Chrono Trigger','Qual personagem é um cavaleiro transformado em sapo?','Frog','Robo','Magus','Crono']
 ]
};
const extraRows = {
 "easy": [
  [
   "Minecraft",
   "Qual animal fornece lã ao ser tosquiado?",
   "Ovelha",
   "Vaca",
   "Porco",
   "Galinha"
  ],
  [
   "Minecraft",
   "Qual item permite dormir e definir o ponto de renascimento no Overworld?",
   "Cama",
   "Baú",
   "Fornalha",
   "Bigorna"
  ],
  [
   "Pokémon",
   "Qual objeto é usado para capturar Pokémon?",
   "Poké Bola",
   "Anel",
   "Escudo",
   "Pergaminho"
  ],
  [
   "Super Mario",
   "Qual princesa costuma ser resgatada por Mario no Reino dos Cogumelos?",
   "Peach",
   "Zelda",
   "Samus",
   "Lara"
  ],
  [
   "Super Mario",
   "Qual personagem é conhecido como o rei dos Koopas?",
   "Bowser",
   "Luigi",
   "Toad",
   "Yoshi"
  ],
  [
   "Sonic",
   "Qual é a cor mais associada ao Sonic?",
   "Azul",
   "Verde",
   "Vermelho",
   "Amarelo"
  ],
  [
   "Tetris",
   "Qual é o objetivo ao encaixar as peças no modo clássico?",
   "Completar linhas horizontais",
   "Formar palavras",
   "Capturar monstros",
   "Marcar gols"
  ],
  [
   "Pac-Man",
   "Quais inimigos perseguem Pac-Man no labirinto?",
   "Fantasmas",
   "Dragões",
   "Robôs gigantes",
   "Tubarões"
  ],
  [
   "The Sims",
   "O que o jogador controla principalmente em The Sims?",
   "A vida de personagens",
   "Uma nave espacial",
   "Uma equipe de futebol",
   "Uma colônia de formigas"
  ],
  [
   "Stardew Valley",
   "Qual atividade está no centro da vida na fazenda?",
   "Cultivar plantações",
   "Pilotar jatos",
   "Correr em pistas",
   "Construir foguetes"
  ],
  [
   "Counter-Strike",
   "Como são chamadas as duas equipes tradicionais de Counter-Strike?",
   "Terroristas e Contraterroristas",
   "Alliance e Horde",
   "Radiant e Dire",
   "Azul e Laranja"
  ],
  [
   "Geral",
   "Qual dispositivo é mais usado para mover o cursor no PC?",
   "Mouse",
   "Microfone",
   "Impressora",
   "Webcam"
  ],
  [
   "Geral",
   "O que significa jogar em modo cooperativo?",
   "Trabalhar em equipe por um objetivo",
   "Jogar sempre sem internet",
   "Jogar apenas contra amigos",
   "Usar apenas o teclado"
  ],
  [
   "Animal Crossing",
   "Qual atividade faz parte de Animal Crossing?",
   "Decorar sua casa",
   "Desarmar uma bomba em toda partida",
   "Vencer corridas de Fórmula 1",
   "Comandar tanques de guerra"
  ],
  [
   "Fall Guys",
   "Que tipo de desafio os participantes enfrentam em Fall Guys?",
   "Provas com obstáculos",
   "Partidas de xadrez",
   "Simulações de voo",
   "Batalhas de cartas"
  ]
 ],
 "medium": [
  [
   "Minecraft",
   "Qual minério é usado para criar circuitos e mecanismos?",
   "Redstone",
   "Carvão",
   "Quartzo",
   "Lápis-lazúli"
  ],
  [
   "Minecraft",
   "Qual encantamento permite coletar certos blocos em sua forma original?",
   "Toque Suave",
   "Fortuna",
   "Afiação",
   "Proteção"
  ],
  [
   "Pokémon",
   "Qual tipo é super eficaz contra Pokémon do tipo Água, desconsiderando tipos secundários?",
   "Elétrico",
   "Fogo",
   "Aço",
   "Gelo"
  ],
  [
   "Pokémon",
   "Qual é a evolução de Magikarp?",
   "Gyarados",
   "Lapras",
   "Dragonite",
   "Seaking"
  ],
  [
   "The Legend of Zelda",
   "Qual povo tem ligação com a Montanha da Morte e se alimenta de rochas?",
   "Gorons",
   "Zoras",
   "Gerudos",
   "Ritos"
  ],
  [
   "Stardew Valley",
   "Qual personagem administra a loja de sementes na Vila Pelicanos?",
   "Pierre",
   "Clint",
   "Willy",
   "Gus"
  ],
  [
   "Stardew Valley",
   "Qual ferramenta é usada para quebrar pedras na mina?",
   "Picareta",
   "Enxada",
   "Regador",
   "Vara de pesca"
  ],
  [
   "Portal",
   "Qual dispositivo é a principal ferramenta para resolver os testes?",
   "Arma de portais",
   "Gravity Gun",
   "Buster Sword",
   "Omni-tool"
  ],
  [
   "Mass Effect",
   "Qual é o sobrenome do comandante protagonista da trilogia original?",
   "Shepard",
   "Ryder",
   "Anderson",
   "Garrus"
  ],
  [
   "BioShock",
   "Qual é o nome da cidade submarina do primeiro BioShock?",
   "Rapture",
   "Columbia",
   "Midgar",
   "Dunwall"
  ],
  [
   "God of War",
   "Qual é o nome do filho de Kratos na saga nórdica?",
   "Atreus",
   "Baldur",
   "Brok",
   "Sindri"
  ],
  [
   "The Witcher",
   "Qual é o nome do protagonista de The Witcher 3?",
   "Geralt de Rívia",
   "Vesemir",
   "Dandelion",
   "Emhyr"
  ],
  [
   "Overwatch",
   "Qual herói usa um grande martelo e uma barreira energética?",
   "Reinhardt",
   "Genji",
   "Hanzo",
   "Zenyatta"
  ],
  [
   "League of Legends",
   "Qual feitiço de invocador causa dano a monstros e é associado ao caçador?",
   "Golpear",
   "Flash",
   "Curar",
   "Incendiar"
  ],
  [
   "Terraria",
   "Qual ferramenta é usada principalmente para cortar árvores?",
   "Machado",
   "Martelo",
   "Picareta",
   "Gancho"
  ]
 ],
 "hard": [
  [
   "Dark Souls",
   "Qual é o nome do ferreiro encontrado na Paróquia dos Mortos-Vivos no primeiro Dark Souls?",
   "Andre de Astora",
   "Vamos",
   "Rickert de Vinheim",
   "Hawkeye Gough"
  ],
  [
   "Dark Souls",
   "Qual dupla de chefes guarda o caminho até Gwynevere em Anor Londo?",
   "Ornstein e Smough",
   "Artorias e Sif",
   "Gwyn e Nito",
   "Queelag e Priscilla"
  ],
  [
   "Bloodborne",
   "Qual é a cidade central em que começa a caçada?",
   "Yharnam",
   "Lordran",
   "Boletaria",
   "Drangleic"
  ],
  [
   "Sekiro",
   "Qual é o nome do jovem senhor que o protagonista protege?",
   "Kuro",
   "Genichiro",
   "Isshin",
   "Gyoubu"
  ],
  [
   "Hollow Knight",
   "Qual é o nome da cidade chuvosa no centro de Hallownest?",
   "Cidade das Lágrimas",
   "Boca Suja",
   "Ninho Profundo",
   "Bacia Antiga"
  ],
  [
   "Hollow Knight",
   "Qual personagem vende mapas em várias regiões?",
   "Cornifer",
   "Sly",
   "Quirrel",
   "Zote"
  ],
  [
   "Final Fantasy VII",
   "Qual é o nome da cidade controlada pela Shinra no início do jogo?",
   "Midgar",
   "Nibelheim",
   "Junon",
   "Wutai"
  ],
  [
   "Final Fantasy X",
   "Qual esporte é praticado por Tidus?",
   "Blitzball",
   "Triple Triad",
   "Chocobo Racing",
   "Sphere Break"
  ],
  [
   "Chrono Trigger",
   "Qual personagem robótico pode integrar o grupo?",
   "Robo",
   "Frog",
   "Magus",
   "Ayla"
  ],
  [
   "Castlevania",
   "Quem é o protagonista de Symphony of the Night?",
   "Alucard",
   "Simon Belmont",
   "Trevor Belmont",
   "Soma Cruz"
  ],
  [
   "Metroid",
   "Qual é o nome da caçadora de recompensas protagonista?",
   "Samus Aran",
   "Jill Valentine",
   "Alyx Vance",
   "Faith Connors"
  ],
  [
   "Metal Gear Solid",
   "Qual unidade de forças especiais tem membros como Psycho Mantis e Sniper Wolf?",
   "FOXHOUND",
   "S.T.A.R.S.",
   "N7",
   "Black Mesa"
  ],
  [
   "Resident Evil",
   "Qual unidade policial tem Chris Redfield e Jill Valentine no primeiro jogo?",
   "S.T.A.R.S.",
   "FOXHOUND",
   "BSAA",
   "Umbrella Security Service"
  ],
  [
   "The Elder Scrolls",
   "Qual é o nome da ordem de assassinos conhecida como Dark Brotherhood em português?",
   "Irmandade Sombria",
   "Companheiros",
   "Lâminas",
   "Vigilantes de Stendarr"
  ],
  [
   "DOOM",
   "Qual arma é conhecida pela sigla BFG?",
   "BFG 9000",
   "Super Shotgun",
   "Plasma Rifle",
   "Chaingun"
  ]
 ]
};
for (const difficulty of Object.keys(rows)) rows[difficulty].push(...extraRows[difficulty]);
module.exports = Object.entries(rows).flatMap(([difficulty, questions]) => questions.map(([category, text, ...options], i) => ({id:`${difficulty}-${i+1}`, difficulty, category, text, options, correct:0})));
