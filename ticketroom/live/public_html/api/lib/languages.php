<?php
// South Africa's official languages in the website assistant.
//
// With Gemini (the AI Chatbot) on, the assistant answers in the language the
// person writes in, or the one they pick in the chat. Without it, answers come
// from the help articles, which are in English, so the assistant's own short
// replies (greetings, thanks, "I didn't understand") come in the person's
// language and a help article answer starts with a line saying it is in English.
//
// The wording below is kept simple on purpose. Have a first-language speaker
// read any change before it goes live.
declare(strict_types=1);

const SA_LANGS = ['en' => 'English', 'af' => 'Afrikaans', 'zu' => 'isiZulu', 'xh' => 'isiXhosa', 'st' => 'Sesotho', 'tn' => 'Setswana',
    'nso' => 'Sepedi', 'ts' => 'Xitsonga', 'ss' => 'siSwati', 've' => 'Tshivenda', 'nr' => 'isiNdebele'];

// The assistant's own words. English is in assistant_small_talk() and assistant_reply().
function sa_phrases(): array
{
    static $p = null;
    return $p ??= [
        'af' => [
            'greet' => 'Hallo, ek is die TicketRoom-assistent. Vra my oor kaartjies, geleenthede, terugbetalings of om kaartjies te verkoop.',
            'hello' => 'Hallo daar. Ek kan jou help om geleenthede en kaartjies te vind, kaartjies wat jy gekoop het uit te sorteer, of jou eie geleentheid te lys. Waarmee kan ek help?',
            'howareyou' => 'Dit gaan goed, dankie dat jy vra. Hoe kan ek jou vandag met kaartjies of geleenthede help?',
            'thanks' => 'Plesier. Kan ek met enigiets anders help?',
            'more' => 'Uitstekend. Kan ek met enigiets anders help?',
            'bye' => 'Dankie vir die gesels. Geniet jou geleentheid, en kom gerus weer.',
            'callback' => 'Natuurlik. Gebruik die knoppie hieronder om te vra dat ons span jou terugbel.',
            'english' => 'Ons hulpartikels is tans net in Engels, so hier is die antwoord in Engels:',
            'unsure' => 'Jammer, ek verstaan dit nog nie. Ek verstaan tans Engels die beste. Vra my in Engels, of gebruik die knoppie hieronder sodat ons span jou kan terugbel.',
            'placeholder' => "Vra 'n vraag…",
        ],
        'zu' => [
            'greet' => 'Sawubona, ngingumsizi weTicketRoom. Ngibuze ngamathikithi, imicimbi, ukubuyiselwa imali noma ukuthengisa amathikithi.',
            'hello' => 'Sawubona. Ngingakusiza kanjani namuhla ngamathikithi noma imicimbi?',
            'howareyou' => 'Ngiyaphila, ngiyabonga ngokubuza. Ngingakusiza kanjani namuhla ngamathikithi noma imicimbi?',
            'thanks' => 'Wamukelekile. Ingabe kukhona okunye engingakusiza ngakho?',
            'more' => 'Kuhle. Ingabe kukhona okunye engingakusiza ngakho?',
            'bye' => 'Siyabonga ngokuxoxa nathi. Ujabulele umcimbi wakho.',
            'callback' => 'Yebo. Sebenzisa inkinobho engezansi ukucela ukuthi ithimba lethu likushayele.',
            'english' => 'Izihloko zethu zosizo zisesiNgisini okwamanje, ngakho nansi impendulo ngesiNgisi:',
            'unsure' => 'Uxolo, angikakuqondi lokho. Okwamanje ngiqonda isiNgisi kangcono. Ngibuze ngesiNgisi, noma usebenzise inkinobho engezansi ukuze ithimba lethu likushayele.',
            'placeholder' => 'Buza umbuzo…',
        ],
        'xh' => [
            'greet' => 'Molo, ndingumncedisi weTicketRoom. Ndibuze ngamatikiti, imisitho, ukubuyiselwa imali okanye ukuthengisa amatikiti.',
            'hello' => 'Molo. Ndingakunceda njani namhlanje ngamatikiti okanye imisitho?',
            'howareyou' => 'Ndiphilile, enkosi ngokubuza. Ndingakunceda njani namhlanje ngamatikiti okanye imisitho?',
            'thanks' => 'Wamkelekile. Ingaba ikhona enye into endingakunceda ngayo?',
            'more' => 'Kulungile. Ingaba ikhona enye into endingakunceda ngayo?',
            'bye' => 'Enkosi ngokuncokola nathi. Konwabele umsitho wakho.',
            'callback' => 'Ewe. Sebenzisa iqhosha elingezantsi ukucela ukuba iqela lethu likufowunele.',
            'english' => 'Amanqaku ethu oncedo akwisiNgesi okwangoku, ngoko nantsi impendulo ngesiNgesi:',
            'unsure' => 'Uxolo, andikayiqondi loo nto. Okwangoku ndiqonda isiNgesi ngcono. Ndibuze ngesiNgesi, okanye usebenzise iqhosha elingezantsi ukuze iqela lethu likufowunele.',
            'placeholder' => 'Buza umbuzo…',
        ],
        'st' => [
            'greet' => 'Dumela, ke mothusi wa TicketRoom. Mpotse ka ditekete, diketsahalo, ho busetswa tjhelete kapa ho rekisa ditekete.',
            'hello' => 'Dumela. Nka o thusa jwang kajeno ka ditekete kapa diketsahalo?',
            'howareyou' => 'Ke phela hantle, ke a leboha ha o botsa. Nka o thusa jwang kajeno ka ditekete kapa diketsahalo?',
            'thanks' => 'O amohelehile. Na ho na le ntho e nngwe eo nka o thusang ka yona?',
            'more' => 'Ho lokile. Na ho na le ntho e nngwe eo nka o thusang ka yona?',
            'bye' => 'Re a leboha ka puisano. Natefelwa ke ketsahalo ya hao.',
            'callback' => 'Ehlile. Sebedisa konopo e ka tlase ho kopa hore sehlopha sa rona se o letsetse.',
            'english' => 'Dihlooho tsa rona tsa thuso di ka Senyesemane hajwale, kahoo karabo ke ena ka Senyesemane:',
            'unsure' => 'Tshwarelo, ha ke e utlwisise seo hajwale. Hajwale ke utlwisisa Senyesemane hantle. Mpotse ka Senyesemane, kapa o sebedise konopo e ka tlase hore sehlopha sa rona se o letsetse.',
            'placeholder' => 'Botsa potso…',
        ],
        'tn' => [
            'greet' => 'Dumela, ke mothusi wa TicketRoom. Mpotse ka ditekete, ditiragalo, go busediwa madi kgotsa go rekisa ditekete.',
            'hello' => 'Dumela. Nka go thusa jang gompieno ka ditekete kgotsa ditiragalo?',
            'howareyou' => 'Ke tsogile sentle, ke a leboga go botsa. Nka go thusa jang gompieno ka ditekete kgotsa ditiragalo?',
            'thanks' => 'O amogelesegile. A go na le sengwe se sengwe se nka go thusang ka sona?',
            'more' => 'Go siame. A go na le sengwe se sengwe se nka go thusang ka sona?',
            'bye' => 'Re a leboga ka puisano. Itumelele tiragalo ya gago.',
            'callback' => 'Ee. Dirisa konopo e e fa tlase go kopa gore setlhopha sa rona se go leletse.',
            'english' => 'Ditlhogo tsa rona tsa thuso di ka Sekgoa ga jaana, ka jalo karabo ke eno ka Sekgoa:',
            'unsure' => 'Maitshwarelo, ga ke ise ke tlhaloganye seo. Ga jaana ke tlhaloganya Sekgoa botoka. Mpotse ka Sekgoa, kgotsa o dirise konopo e e fa tlase gore setlhopha sa rona se go leletse.',
            'placeholder' => 'Botsa potso…',
        ],
        'nso' => [
            'greet' => 'Thobela, ke mothuši wa TicketRoom. Mpotšiše ka dithekethe, ditiragalo, go bušetšwa tšhelete goba go rekiša dithekethe.',
            'hello' => 'Thobela. Nka go thuša bjang lehono ka dithekethe goba ditiragalo?',
            'howareyou' => 'Ke phela gabotse, ke a leboga go botšiša. Nka go thuša bjang lehono ka dithekethe goba ditiragalo?',
            'thanks' => 'O amogelegile. Na go na le se sengwe seo nka go thušago ka sona?',
            'more' => 'Go lokile. Na go na le se sengwe seo nka go thušago ka sona?',
            'bye' => 'Re a leboga ka poledišano. Ipshine ka tiragalo ya gago.',
            'callback' => 'Ee. Šomiša konopo ye e lego ka fase go kgopela gore sehlopha sa rena se go leletše.',
            'english' => 'Dihlogo tša rena tša thušo di ka Seisemane bjale, ka fao karabo ke ye ka Seisemane:',
            'unsure' => 'Ke maswabi, ga se ka kwešiša seo bjale. Bjale ke kwešiša Seisemane kaone. Mpotšiše ka Seisemane, goba o šomiše konopo ye e lego ka fase gore sehlopha sa rena se go leletše.',
            'placeholder' => 'Botšiša potšišo…',
        ],
        'ts' => [
            'greet' => 'Avuxeni, ndzi mupfuni wa TicketRoom. Ndzi vutise hi swithikithi, swiendlakalo, ku vuyiseriwa mali kumbe ku xavisa swithikithi.',
            'hello' => 'Avuxeni. Ndzi nga ku pfuna njhani namuntlha hi swithikithi kumbe swiendlakalo?',
            'howareyou' => 'Ndzi kona, inkomu hi ku vutisa. Ndzi nga ku pfuna njhani namuntlha hi swithikithi kumbe swiendlakalo?',
            'thanks' => "U amukelekile. Xana ku na swin'wana leswi ndzi nga ku pfunaka ha swona?",
            'more' => "Swi kahle. Xana ku na swin'wana leswi ndzi nga ku pfunaka ha swona?",
            'bye' => 'Inkomu hi ku burisana na hina. Tiphine hi xiendlakalo xa wena.',
            'callback' => 'Ina. Tirhisa batheni leyi nga laha hansi ku kombela leswaku ntlawa wa hina wu ku ringela.',
            'english' => 'Swihloko swa hina swa mpfuno swi le Xinghezini sweswi, kutani hi leyi nhlamulo hi Xinghezi:',
            'unsure' => 'Ndzi khomele, a ndzi si swi twisisa sweswo. Sweswi ndzi twisisa Xinghezi kahle. Ndzi vutise hi Xinghezi, kumbe u tirhisa batheni leyi nga laha hansi leswaku ntlawa wa hina wu ku ringela.',
            'placeholder' => 'Vutisa xivutiso…',
        ],
        'ss' => [
            'greet' => 'Sawubona, ngingumsiti weTicketRoom. Ngibute ngemathikithi, imicimbi, kubuyiselwa imali noma kutsengisa emathikithi.',
            'hello' => 'Sawubona. Ngingakusita njani lamuhla ngemathikithi noma imicimbi?',
            'howareyou' => 'Ngikhona, ngiyabonga ngekubuta. Ngingakusita njani lamuhla ngemathikithi noma imicimbi?',
            'thanks' => 'Wemukelekile. Kukhona lokunye lengingakusita ngako?',
            'more' => 'Kuhle. Kukhona lokunye lengingakusita ngako?',
            'bye' => 'Siyabonga ngekuchoca natsi. Jabulela umcimbi wakho.',
            'callback' => 'Yebo. Sebentisa inkinobho lengentasi kucela kutsi licembu letfu likushayele.',
            'english' => 'Tihloko tetfu tekusita tiseSingisini nyalo, ngako nayi imphendvulo ngeSingisi:',
            'unsure' => 'Ngiyacolisa, angikakucondzi loko. Nyalo ngicondza siNgisi kancono. Ngibute ngesiNgisi, noma usebentise inkinobho lengentasi kute licembu letfu likushayele.',
            'placeholder' => 'Buta umbuto…',
        ],
        've' => [
            'greet' => 'Ndaa, ndi muthusi wa TicketRoom. Mbudziseni nga ha dzithikithi, zwiitea, u vhuedzedzwa tshelede kana u rengisa dzithikithi.',
            'hello' => 'Ndaa. Ndi nga ni thusa hani ṋamusi nga ha dzithikithi kana zwiitea?',
            'howareyou' => 'Ndi hone, ndo livhuwa u vhudzisa. Ndi nga ni thusa hani ṋamusi nga ha dzithikithi kana zwiitea?',
            'thanks' => 'Ni a ṱanganedzwa. Hu na zwiṅwe zwine nda nga ni thusa ngazwo?',
            'more' => 'Zwo luga. Hu na zwiṅwe zwine nda nga ni thusa ngazwo?',
            'bye' => 'Ro livhuwa nga u amba na riṋe. Diphineni nga tshiitea tshaṋu.',
            'callback' => 'Ee. Shumisani gunubu ḽi re fhasi u humbela uri tshigwada tshashu tshi ni founele.',
            'english' => 'Zwiṱoho zwashu zwa thuso zwi nga Luisimane zwino, ngauralo phindulo ndi heyi nga Luisimane:',
            'unsure' => 'Ndi humbela pfarelo, a thi athu u zwi pfesesa. Zwino ndi pfesesa Luisimane zwavhuḓi. Mbudziseni nga Luisimane, kana ni shumise gunubu ḽi re fhasi uri tshigwada tshashu tshi ni founele.',
            'placeholder' => 'Vhudzisani mbudziso…',
        ],
        'nr' => [
            'greet' => 'Lotjhani, ngimsizi weTicketRoom. Ngibuze ngamathikidi, imicimbi, ukubuyiselwa imali namkha ukuthengisa amathikidi.',
            'hello' => 'Lotjhani. Ngingakusiza njani namhlanje ngamathikidi namkha imicimbi?',
            'howareyou' => 'Ngisaphila, ngiyathokoza ngokubuza. Ngingakusiza njani namhlanje ngamathikidi namkha imicimbi?',
            'thanks' => 'Wamukelekile. Kukhona okhunye engingakusiza ngakho?',
            'more' => 'Kulungile. Kukhona okhunye engingakusiza ngakho?',
            'bye' => 'Siyathokoza ngokukhuluma nathi. Thabela umcimbi wakho.',
            'callback' => 'Iye. Sebenzisa ikunubhu engaphasi ukubawa bona isiqhema sethu sikuringele.',
            'english' => 'Iinhloko zethu zesizo zisesiNgisini nje, ngalokho nansi ipendulo ngesiNgisi:',
            'unsure' => 'Ngiyacolisa, angikakuzwisisi lokho. Nje ngizwisisa isiNgisi khulu. Ngibuze ngesiNgisi, namkha usebenzise ikunubhu engaphasi bona isiqhema sethu sikuringele.',
            'placeholder' => 'Buza umbuzo…',
        ],
    ];
}
function sa_say(string $lang, string $key): ?string { return sa_phrases()[$lang][$key] ?? null; }

// Words that show which language a message is in: greetings and thanks first,
// then everyday words about tickets. Words shared by languages go to the one
// that uses them most; people can always pick their language in the chat.
const SA_WORDS = [
    'af' => ['hallo', 'goeie', 'goeiemore', 'goeiedag', 'goeienaand', 'dankie', 'totsiens', 'ek', 'jy', 'julle', 'nie', 'hoe', 'waar', 'wat', 'wanneer', 'hoeveel', 'kaartjie', 'kaartjies', 'asseblief', 'geleentheid', 'terugbetaling', 'gekoop', 'het'],
    'zu' => ['sawubona', 'sanibonani', 'ngiyabonga', 'siyabonga', 'yebo', 'unjani', 'kunjani', 'ngicela', 'ngifuna', 'amathikithi', 'ithikithi', 'kanjani', 'kuphi', 'yini', 'ngithenge', 'ngingathola', 'umcimbi', 'imicimbi', 'namuhla'],
    'xh' => ['molo', 'molweni', 'enkosi', 'ndicela', 'ndifuna', 'amatikiti', 'itikiti', 'ndingafumana', 'ndithenge', 'umsitho', 'imisitho', 'namhlanje', 'uphila'],
    'st' => ['lumela', 'dumela', 'dumelang', 'leboha', 'batla', 'tekete', 'jwang', 'kajeno', 'tjhelete', 'ketsahalo', 'diketsahalo', 'hantle'],
    'tn' => ['leboga', 'tsogile', 'jang', 'gompieno', 'madi', 'tiragalo', 'ditiragalo', 'sentle', 'kgotsa'],
    'nso' => ['thobela', 'kgopela', 'nyaka', 'dithekethe', 'thekethe', 'bjang', 'lehono', 'tšhelete', 'gabotse', 'goba'],
    'ts' => ['avuxeni', 'inkomu', 'khensa', 'njhani', 'kombela', 'swithikithi', 'thikithi', 'kwihi', 'xiendlakalo', 'swiendlakalo', 'namuntlha'],
    'ss' => ['emathikithi', 'ngemathikithi', 'kutsi', 'lamuhla', 'kutsenga', 'ngitsenge', 'ngiyacolisa', 'salakahle'],
    've' => ['ndaa', 'livhuwa', 'humbela', 'toda', 'dzithikithi', 'hani', 'ngafhi', 'tshelede', 'tshiitea', 'zwiitea', 'zwavhuḓi', 'zwavhudi'],
    'nr' => ['lotjhani', 'ngiyathokoza', 'siyathokoza', 'ngibawa', 'amathikidi', 'ithikidi', 'namkha'],
];
// The language a message seems to be in, or null for English or unknown.
function sa_detect(string $text): ?string
{
    $words = preg_split('/[^\p{L}\p{M}]+/u', mb_strtolower($text), -1, PREG_SPLIT_NO_EMPTY);
    if (!$words) return null;
    $best = null; $top = 0;
    foreach (SA_WORDS as $lang => $list) {
        $n = count(array_intersect($words, $list));
        if ($n > $top) { $best = $lang; $top = $n; }
    }
    return $best;
}
// The language the assistant answers in: the one picked in the chat, else the
// one the message is written in, else English.
function sa_reply_lang(string $picked, string $question): string
{
    if ($picked !== 'auto' && isset(SA_LANGS[$picked])) return $picked;
    return sa_detect($question) ?? 'en';
}
// For the chat on the website: each language with its greeting and the hint in the box.
function sa_chat_languages(): array
{
    $out = [];
    foreach (SA_LANGS as $code => $name) $out[] = ['code' => $code, 'name' => $name, 'greet' => sa_say($code, 'greet'), 'placeholder' => sa_say($code, 'placeholder')];
    return $out;
}
