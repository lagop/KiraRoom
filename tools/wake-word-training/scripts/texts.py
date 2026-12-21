"""What is said: the phrase, what sounds like it, and ordinary salon talk."""
import random
import re

WAKE_TEXT = ["Oye Kira.", "Oye, Kira.", "¡Oye Kira!", "oye kira", "Oye Kira,", "Oye, Kira,", "Oye Kira...", "¿Oye, Kira?"]
# For the English multi-voice model, said in Spanish sounds.
WAKE_PHONEMES = ["ˈoʝe ˈkiɾa", "ˈoje ˈkiɾa", "ˈoʝe ˈkiɾɐ", "oʝe kˈiɾa", "ˈoʝeˈkiɾa", "ˈoʝe ˈkiːɾa", "ˈoje ˈkiɾa"]

# Close to the phrase but not it: it must stay quiet. («Hoy Kira» is left out: the server takes it as the phrase.)
NEAR_TEXT = [
    "Oye.", "Kira.", "Oye, mira.", "Oye, tira.", "Hola, Kira.", "Oye, Kika.", "Oye, Clara.", "Oye, Kiara.",
    "Oye, chica.", "Oye, quita eso.", "Oye, Karina.", "Oye, Elvira.", "Oye, Irene.", "Mira, Kira.", "Kira, ven.",
    "Oye, guapa.", "Oye, ¿qué hora es?", "Oye, Kiri.", "Oye, Lira.", "Oye, Kia.", "Oye, Pira.", "Oye, gira.",
    "Oye, Ciro.", "Oye, Sira.", "Oye, Vera.", "Oiga, Kira.", "Oye, mi niña.", "Kira, la cita.", "Oye, Kiko.",
    "Oye, mírala.", "Oye, ¿y Kira?", "Cariño, mira.", "Oye, tía.", "Oye, quieta.", "Oye, Kim.", "Oye, Gema.",
    "Tira, tira.", "Mira, mira.", "Oye, Nerea.", "Oye, Sara.", "Oye, Lidia.", "Oye, Marta.", "Oye, Carmen.",
]
NEAR_PHONEMES = ["ˈoʝe", "ˈkiɾa", "ˈoʝe ˈmiɾa", "ˈoʝe ˈtiɾa", "ˈola ˈkiɾa", "ˈoʝe ˈkika", "ˈoʝe ˈklaɾa",
                 "ˈoʝe ˈkiaɾa", "ˈoʝe ˈtʃika", "ˈoʝe ˈliɾa", "ˈoʝe ˈsiɾa", "ˈoʝe ˈbeɾa", "ˈmiɾa ˈkiɾa",
                 "ˈoʝe ˈxiɾa", "ˈoʝe ˈpiɾa", "ˈoja ˈkiɾo", "ˈoʝe ˈkiɾi"]

NAMES = ["Carmen", "Nerea", "Marta", "Aitana", "Noelia", "Ainhoa", "Lucía", "Paula", "Elena", "Sofía", "Laura",
         "Irene", "Cristina", "Raquel", "Pilar", "Rocío", "Inés", "Julia", "Alba", "Sara", "Andrea", "Beatriz",
         "Pablo", "Javier", "Sergio", "Álvaro", "David", "Manuel", "Rosa", "Teresa", "Clara", "Lorena"]
SERVICES = ["el corte", "el tinte", "las mechas", "el balayage", "la manicura", "el peinado", "la keratina",
            "el matiz", "la depilación", "el lavado", "las uñas de gel", "la permanente", "el recogido"]
DAYS = ["hoy", "mañana", "el lunes", "el martes", "el miércoles", "el jueves", "el viernes", "el sábado"]
HOURS = ["a las nueve", "a las diez y media", "a las once", "a las doce", "a la una", "a las cuatro",
         "a las cinco y cuarto", "a las seis", "a las siete menos cuarto"]

TEMPLATES = [
    "{n} viene {d} {h} para {s}.", "¿Le pongo {s} a {n} {d}?", "Mueve la cita de {n} de {d} {h}.",
    "Pásame el secador, que {n} tiene prisa.", "{n}, ¿quieres un café mientras sube el color?",
    "Hoy tenemos la agenda llena hasta {h}.", "¿Cuánto tiempo lleva {s} de {n}?", "Apunta que {n} paga con tarjeta.",
    "Esta tarde no puedo, mejor {d} {h}.", "Qué bonito te ha quedado {s}.", "{n} quiere {s} y luego {s2}.",
    "Se nos ha acabado el oxidante de veinte volúmenes.", "Pon la música un poco más baja, por favor.",
    "¿Has visto las tijeras grandes?", "Cobra a {n} y dale cita para dentro de un mes.",
    "Vale, pues lo dejamos para {d}.", "Mira qué tal ha quedado el color de {n}.", "No, eso no, lo otro.",
    "¿Quién tiene la siguiente clienta?", "Me voy a comer, vuelvo {h}.", "{n} ha llamado para cancelar.",
    "Ten cuidado que el agua sale muy caliente.", "Dale un poco más de volumen arriba.",
    "Ayer vino mucha gente por la tarde.", "Quedan tres cajas de tinte del seis punto tres.",
    "¿Te lo seco con el difusor o liso?", "Hace un frío horrible esta mañana.", "Gracias, guapa, hasta luego.",
    "Oye, ¿me pasas el cepillo redondo?", "Oye, que ha llegado {n}.", "Mira, {n}, siéntate aquí.",
    "Kilo y medio de cosas tengo que hacer hoy.", "Ciro dice que viene más tarde.", "La tira de cera está fría.",
]

EN_SENTENCES = [
    "I think we should leave a little earlier today.", "Could you pass me the brush, please?",
    "The weather has been strange all week.", "She said she would call back after lunch.",
    "Let me check the schedule for tomorrow.", "That color looks really good on you.",
    "We ran out of coffee again this morning.", "Turn the music down a little, will you?",
]


def salon_sentence(rng: random.Random) -> str:
    s1, s2 = rng.sample(SERVICES, 2)
    return rng.choice(TEMPLATES).format(n=rng.choice(NAMES), d=rng.choice(DAYS), h=rng.choice(HOURS), s=s1, s2=s2)


def long_talk(rng: random.Random, sentences: int = 4) -> str:
    return " ".join(salon_sentence(rng) for _ in range(sentences))


# ---- More variety: sentences built from parts, and made-up words with Spanish sounds ----

SUBJECTS = ["Yo", "Mi hermana", "La chica de la revista", "Mi tía Elvira", "El vecino", "Quique", "Mi madre", "Tu prima",
            "La clienta de las diez", "Mi hija", "El repartidor", "Nadie", "Mi novio", "La profesora", "Kiko", "Mi cuñada",
            "Ella", "Nosotras", "Usted", "La peluquera de enfrente", "Mi abuela", "Ciro", "Quino", "Kiara"]
VERBS = ["quiere", "dice que", "ha comprado", "va a llevar", "ha pedido", "no encuentra", "tiene", "busca", "ha visto",
         "prefiere", "se ha cortado", "quiere probar", "me ha contado que", "piensa que", "ha llamado por", "necesita"]
OBJECTS = ["una camisa nueva", "el pelo más claro", "unas mechas cobrizas", "la cita del jueves", "un café con leche",
           "las tijeras de cortar", "un tinte sin amoniaco", "la crema de manos", "el secador grande", "un regalo para su tía",
           "la revista de moda", "el cepillo redondo", "la quiniela", "un kilo de cerezas", "la guitarra", "un kiwi",
           "la química del tinte", "las quinientas fotos", "el kimono rosa", "la mantequilla", "un quitamanchas", "la queratina"]
ENDINGS = ["", " mañana", " esta tarde", " para la boda", " sin decir nada", " porque sí", " otra vez", " cuanto antes",
           " antes de las siete", " en la tienda de la esquina", " con mucha prisa", ", ¿te lo puedes creer?"]
OPENERS = ["", "Oye, ", "Mira, ", "Oye, que ", "Pues ", "Hola, ", "Vale, ", "Oiga, ", "Ay, ", "Bueno, ", "Oye, oye, "]

CONSONANTS = ["", "b", "k", "d", "f", "g", "l", "m", "n", "p", "r", "rr", "s", "t", "ch", "ll", "j", "z", "qu", "c", "bl", "tr", "pr"]
VOWELS = ["a", "e", "i", "o", "u"] * 5 + ["ia", "ie", "ue", "ai", "ei"]


def built_sentence(rng) -> str:
    opener, subject = rng.choice(OPENERS), rng.choice(SUBJECTS)
    if opener and subject.split()[0] in ("Mi", "Tu", "La", "El", "Ella", "Nosotras", "Usted", "Nadie", "Yo"):
        subject = subject[0].lower() + subject[1:]
    return f"{opener}{subject} {rng.choice(VERBS)} {rng.choice(OBJECTS)}{rng.choice(ENDINGS)}."


def _syllable(rng) -> str:
    c = rng.choice(CONSONANTS)
    v = rng.choice(VOWELS)
    if c in ("qu",) and v[0] not in "ei":
        c = "c"
    if c == "c" and v[0] in "ei":
        c = "qu"
    if c == "g" and v[0] in "ei":
        c = "gu"
    return c + v + rng.choice([""] * 8 + ["n", "s", "r", "l"])


def made_up(rng, words: int = 6) -> str:
    """Words that do not exist but sound Spanish: every sound combination, never the phrase."""
    while True:
        out = ["".join(_syllable(rng) for _ in range(rng.randint(1, 3))) for _ in range(words)]
        text = " ".join(out)
        if not re.search(r"(k|qu)i(r|rr)a", text):
            return text.capitalize() + "."


