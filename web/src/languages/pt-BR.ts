import type { Speech } from "../../../shared/speech.ts";

export const speech: Speech = {
  units: {
    lb: ["lb", "lb", "libra", "libras"],
    oz: ["oz", "oz", "onça", "onças"],
    kg: ["kg", "kg", "quilo", "quilos", "kilo", "kilos", "quilograma", "quilogramas"],
    g: ["g", "g", "gr", "grama", "gramas"],
    L: ["L", "L", "litro", "litros"],
    mL: ["ml", "ml", "mililitro", "mililitros"],
    gal: ["gal", "gal", "galão", "galões"],
    dozen: ["dúzia", "dúzias", "duzia", "duzias"],
    ct: ["un.", "un.", "un", "unid", "unidade", "unidades"],
    pack: ["pacote", "pacotes", "pct", "embalagem", "embalagens"],
    bag: ["saco", "sacos", "sacola", "sacolas"],
    box: ["caixa", "caixas", "cx"],
    can: ["lata", "latas"],
    bottle: ["garrafa", "garrafas"],
    jar: ["pote", "potes", "vidro", "vidros"],
    bunch: ["maço", "maços", "molho", "molhos"],
    loaf: ["filão", "filões"],
    carton: ["caixinha", "caixinhas"],
    head: ["cabeça", "cabeças"],
    case: ["fardo", "fardos", "engradado", "engradados"],
    roll: ["rolo", "rolos"],
  },
  head: "first",
  sections: {
    Produce:
      "fruta,verdura,legume,salada,alface,rúcula,agrião,espinafre,couve,couve-flor,repolho,brócolis,acelga,tomate,pepino,pimentão,pimenta fresca,cebola,cebolinha,alho,alho-poró,cenoura,beterraba,rabanete,nabo,salsão,aipo,batata,batata-doce,mandioca,aipim,macaxeira,inhame,mandioquinha,abóbora,abobrinha,chuchu,quiabo,berinjela,jiló,alcachofra,aspargo,cogumelo,champignon,vagem,milho verde,maçã,pera,banana,laranja,mexerica,tangerina,limão,uva,morango,framboesa,mirtilo,amora,cereja,ameixa,pêssego,nectarina,melão,melancia,abacaxi,manga,mamão,kiwi,abacate,goiaba,maracujá,romã,figo,caqui,caju,coco,açaí,salsinha,salsa,coentro,manjericão,hortelã,alecrim,tomilho,gengibre,tofu",
    Bakery:
      "pão,pães,pãozinho,baguete,bisnaguinha,croissant,bolo,torta,sonho,rosca,tortilha,pita,brioche,muffin,panetone",
    "Meat & Seafood":
      "carne,carne moída,frango,peru,boi,vitela,porco,cordeiro,pato,bife,filé,filé mignon,picanha,alcatra,contrafilé,patinho,acém,costela,costelinha,lombo,coxa,sobrecoxa,peito de frango,asa,almôndega,hambúrguer,linguiça,bacon,carne seca,peixe,salmão,bacalhau,tilápia,merluza,pescada,sardinha fresca,camarão,lagosta,caranguejo,mexilhão,lula,polvo",
    Deli: "presunto,salame,mortadela,peito de peru,salsicha,salsichas,frios,apresuntado,hommus,homus",
    "Dairy & Eggs":
      "leite,iogurte,queijo,requeijão,manteiga,margarina,creme de leite,nata,ovo,ovos,muçarela,mussarela,mozarela,parmesão,ricota,cream cheese,coalhada,leite fermentado,leite de amêndoas,leite de aveia,leite de soja,pão de queijo fresco",
    Frozen: "sorvete,picolé,gelo,pizza,nuggets,polpa de fruta,lasanha pronta",
    Pantry:
      "arroz,feijão,feijões,macarrão,espaguete,massa,lasanha,cuscuz,quinoa,aveia,cereal,granola,farinha,farofa,fubá,amido de milho,maisena,polvilho,tapioca,açúcar,adoçante,sal,pimenta,pimenta-do-reino,tempero,canela,cominho,orégano,páprica,colorau,cúrcuma,açafrão,curry,louro,baunilha,fermento,bicarbonato,óleo,azeite,vinagre,molho,molho de tomate,extrato de tomate,maionese,mostarda,ketchup,caldo,sopa,lentilha,grão-de-bico,grão de bico,ervilha,milho,atum,sardinha,azeitona,palmito,leite de coco,leite condensado,leite em pó,mel,geleia,pasta de amendoim,creme de avelã,goiabada,cacau,achocolatado,gelatina,farinha de rosca,castanha,castanha-do-pará,nozes,amêndoa,semente,linhaça,chia,uva passa,tâmara",
    Snacks:
      "biscoito,bolacha,salgadinho,batata chips,pipoca,chocolate,bombom,bala,chiclete,barrinha,barra de cereal,amendoim,castanha de caju,pistache,paçoca,torrada",
    Drinks:
      "água,água de coco,suco,refrigerante,guaraná,limonada,chá,chimarrão,erva-mate,café,cerveja,vinho,espumante,cachaça,rum,vodca,gim,uísque,energético,cápsulas de café",
    Household:
      "papel higiênico,papel toalha,guardanapo,detergente,sabão em pó,sabão líquido,sabão,amaciante,água sanitária,alvejante,desinfetante,limpador,multiuso,limpa-vidros,álcool,esponja,palha de aço,pano,saco de lixo,sacos de lixo,papel alumínio,papel-alumínio,filme plástico,papel-manteiga,papel manteiga,vela,pilha,lâmpada,fósforo,vassoura,rodo,luva,inseticida",
    "Personal Care":
      "xampu,shampoo,condicionador,sabonete,desodorante,pasta de dente,creme dental,escova de dente,fio dental,enxaguante bucal,hidratante,protetor solar,aparelho de barbear,lâmina,espuma de barbear,absorvente,lenço de papel,algodão,cotonete,curativo,vitamina,ibuprofeno,paracetamol,dipirona,aspirina,maquiagem,esmalte",
    Baby: "fralda,lenço umedecido,lenços umedecidos,papinha,fórmula infantil,mamadeira,chupeta",
    Pets: "ração,areia para gato,areia de gato,petisco para cachorro",
  },
  anywhere: {
    Pantry: " (?:em lata|em conserva|em calda) ",
    Frozen: " congelad[oa]s? ",
    Baby: " (?:para|de) bebes? ",
    Pets: " (?:para|de) (?:cachorro|cao|caes|gato|pet)s? ",
  },
  ends: [
    ["oes", "ao"],
    ["aes", "ao"],
    ["(?<=[rz])es", ""],
    ["ns", "m"],
    ["(?<=[aeiou])s", ""],
  ],
  recipe: {
    units: {
      tbsp: "colher(?:es)?(?:\\s*\\(?\\s*(?:de\\s+)?sopa\\s*\\)?)|c\\.?\\s*s\\.|colher(?:es)?(?!\\s*\\(?\\s*(?:de\\s+)?(?:chá|café|sobremesa))",
      tsp: "colher(?:es)?\\s*\\(?\\s*(?:de\\s+)?(?:chá|café|sobremesa)\\s*\\)?|colherinhas?",
      cups: "xícaras?(?:\\s*\\(?\\s*(?:de\\s+)?chá\\s*\\)?)?|copos?",
      oz: "onças?",
      lb: "libras?",
      g: "gramas?|gr",
      kg: "quilos?|kilos?",
      ml: "mililitros?",
      l: "litros?",
      pinch: "pitadas?",
      dash: "fios?|gotinhas?",
      handful: "punhados?",
      sprigs: "ramos?|raminhos?|galhos?",
      cloves: "dentes?",
      slices: "fatias?|rodelas?",
      pieces: "unidades?|pedaços?",
      cans: "latas?",
      jars: "potes?|vidros?",
      bottles: "garrafas?",
      packages: "pacotes?|envelopes?|sachês?|tabletes?",
      boxes: "caixas?",
      cartons: "caixinhas?",
      bags: "sacos?",
      bunches: "maços?|molhos?",
      heads: "cabeças?",
      dozen: "dúzias?",
      leaves: "folhas?",
      drops: "gotas?",
    },
    about: "cerca\\s+de|aproximadamente|uns|umas|uma?",
    of: "de\\s+",
    size: "pequen[oa]s?|médi[oa]s?|grandes?|chei[oa]s?|ras[oa]s?",
    prep: "finamente",
    prepAfter:
      "(?:finamente\\s+|bem\\s+|recém\\s+)?(?:picad|cortad|fatiad|descascad|lavad|escorrid|batid|derretid|amolecid|espremid|amassad|ralad|cozid|desfiad|triturad)[oa]s?|picadinh[oa]s?|em\\s+(?:cubos|cubinhos|rodelas|tiras|fatias|pedaços|lâminas|metades)|em\\s+temperatura\\s+ambiente|pequen[oa]s?|médi[oa]s?|grandes?",
    kind: "fresc[oa]s?|congelad[oa]s?|madur[oa]s?|cru[as]?|crus|sec[oa]s?|sem\\s+(?:pele|osso|sal)|orgânic[oa]s?|fri[oa]s?|quentes?|morn[oa]s?|gelad[oa]s?",
    aside:
      "a\\s+gosto|à\\s+gosto|opcional|opcionais|q\\.?\\s*b\\.?|o\\s+quanto\\s+baste|para\\s+(?:servir|decorar|fritar|untar|polvilhar)|se\\s+(?:quiser|necessário)",
    pantry:
      "água(?:\\s+(?:fria|quente|morna|gelada|fervente))?|gelo|sal|pimenta|sal\\s+e\\s+pimenta|pimenta-do-reino|sal\\s+grosso",
    heading: "para\\s+(?:o|a|os|as)",
  },
  page: {
    ingredients: "ingredientes?|você vai precisar",
    steps: "modo de preparo|modo de fazer|preparo|instruções|passos|como fazer",
    notes: "notas?|dicas?|observações|observação",
    serves: "rende|serve|porções|rendimento|para|pessoas",
    top: "tempo|preparo|cozimento|total|rendimento",
    source: "fonte|de",
    categories: "categorias?|etiquetas?|marcadores",
  },
  columns: {
    item: "ite(?:m|ns)|artigos?|produtos?|nome|ingredientes?",
    qty: "quantidade|qtde?\\.?|número",
    unit: "unidades?|medida",
    note: "notas?|observaç(?:ão|ões)|obs\\.?|descrição",
    done: "comprado|feito|marcado|ok",
  },
  times: {
    hour: "horas?|hrs?",
    minute: "minutos?|mins?",
    second: "segundos?|segs?",
    to: "a|ou|até",
    and: "e",
    half: "e\\s+meia",
    quarter: "e\\s+quinze",
    numbers: {
      um: 1, uma: 1, dois: 2, duas: 2, três: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, doze: 12,
      quinze: 15, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, noventa: 90,
    }, // prettier-ignore
    words: { "meia\\s+hora": 30, "(?:um\\s+)?quarto\\s+de\\s+hora": 15 },
  },
};
