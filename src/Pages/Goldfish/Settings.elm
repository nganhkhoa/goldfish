module Pages.Goldfish.Settings exposing (Model, Msg, page)

import Html exposing (..)
import Html.Attributes exposing (class, disabled, type_, value, checked)
import Html.Events exposing (onClick, onInput)
import Json.Decode as Decode
import Json.Encode as Encode

import Route exposing (Route)
import Page exposing (Page)
import View exposing (View)

import Effect exposing (Effect)
import Ports
import Shared
import Shared.Model
import Layouts


type Tab
    = Installation DatabaseStatus

type DatabaseStatus
    = Ready
    | Checking
    | NeedsInstall
    | Installing String


type alias Model =
    { tab : Tab
    , scriptFont : String
    , pinyinStyle : String
    , toneScheme : String
    }

-- settings should propagate to the shared state
-- or it should collect from the setting key in local storage
type Msg
    = None
    | SetScriptFont String
    | SetPinyinStyle String
    | SetToneScheme String
    | InitiateInstall
    | ReceivedDatabaseStatus Bool
    | InstallProgressReceived String

page : Shared.Model -> Route () -> Page Model Msg
page shared route =
    Page.new
        { init = \_ -> initFromShared shared
        , update = update
        , subscriptions = subscriptions
        , view = view
        }
    |> Page.withLayout toLayout

init : () -> ( Model, Effect Msg )
init _ =
    ( { tab = Installation Checking, scriptFont = "machine", pinyinStyle = "marks", toneScheme = "standard" }
    , Effect.sendCmd (Ports.requestDbStatus ())
    )

initFromShared : Shared.Model -> ( Model, Effect Msg )
initFromShared shared =
    ( { tab =
            Installation
                (case shared.dbStatus of
                    Shared.Model.Ready -> Ready
                    Shared.Model.NeedsInstall -> NeedsInstall
                    Shared.Model.Installing progress -> Installing progress
                    Shared.Model.Checking -> Checking
                )
      , scriptFont = "machine"
      , pinyinStyle = "marks"
      , toneScheme = "standard"
      }
    , Effect.sendCmd (Ports.requestDbStatus ())
    )


toLayout : Model -> Layouts.Layout Msg
toLayout model =
    Layouts.Main
        { }

subscriptions : Model -> Sub Msg
subscriptions model =
    Sub.batch
        [ Ports.dbStatusReceived ReceivedDatabaseStatus
        , Ports.installProgress InstallProgressReceived
        ]

update : Msg -> Model -> ( Model, Effect Msg )
update msg model =
    case msg of
        SetScriptFont font ->
            ( { model | scriptFont = font }, preferenceEffect model.pinyinStyle model.toneScheme font )
        SetPinyinStyle style ->
            ( { model | pinyinStyle = style }, preferenceEffect style model.toneScheme model.scriptFont )
        SetToneScheme scheme ->
            ( { model | toneScheme = scheme }, preferenceEffect model.pinyinStyle scheme model.scriptFont )
        InitiateInstall ->
            ( { model | tab = Installation (Installing "Preparing...") }
            , Effect.sendCmd (Ports.startDbInstall ())
            )
        InstallProgressReceived progress ->
            ( { model | tab = Installation (Installing progress) }
            , Effect.none
            )
        ReceivedDatabaseStatus True ->
            ( { model | tab = Installation Ready }
            , Effect.none
            )
        ReceivedDatabaseStatus False ->
            ( { model | tab = Installation NeedsInstall }
            , Effect.none
            )

        _ -> (model, Effect.none)

preferenceEffect : String -> String -> String -> Effect Msg
preferenceEffect pinyinStyle toneScheme scriptFont =
    Effect.sendCmd (Ports.setDisplayPreferences (Encode.object
        [ ( "scriptFont", Encode.string scriptFont )
        , ( "pinyinStyle", Encode.string pinyinStyle )
        , ( "toneScheme", Encode.string toneScheme )
        ]))

view : Model -> View Msg
view model =
    { title = "Settings"
    , body =
        [ div
            [ class "settings" ]
            [ renderByTab model.tab
            , preferencePanel model
            ]
        ]
    }

preferencePanel : Model -> Html Msg
preferencePanel model =
    section [ class "preference-panel" ]
        [ h2 [] [ text "Reading display" ]
        , p [] [ text "Chinese and Japanese use larger, clearer CJK fonts. Choose a script style and pronunciation display." ]
        , label [] [ text "CJK font", div [ class "preference-buttons" ]
            [ button [ class (if model.scriptFont == "machine" then "choice active" else "choice"), onClick (SetScriptFont "machine") ] [ text "Machine / print" ]
            , button [ class (if model.scriptFont == "handwriting" then "choice active" else "choice"), onClick (SetScriptFont "handwriting") ] [ text "Handwriting" ]
            ] ]
        , label [] [ text "Pinyin", div [ class "preference-buttons" ]
            [ button [ class (if model.pinyinStyle == "marks" then "choice active" else "choice"), onClick (SetPinyinStyle "marks") ] [ text "Tone marks (mā)" ]
            , button [ class (if model.pinyinStyle == "numbers" then "choice active" else "choice"), onClick (SetPinyinStyle "numbers") ] [ text "Tone numbers" ]
            ] ]
        , label [] [ text "Tone colors", div [ class "preference-buttons" ]
            [ button [ class (if model.toneScheme == "standard" then "choice active" else "choice"), onClick (SetToneScheme "standard") ] [ text "Standard" ]
            , button [ class (if model.toneScheme == "pleco" then "choice active" else "choice"), onClick (SetToneScheme "pleco") ] [ text "Pleco" ]
            , button [ class (if model.toneScheme == "hanping" then "choice active" else "choice"), onClick (SetToneScheme "hanping") ] [ text "Hanping" ]
            ] ]
        ]

renderByTab : Tab -> Html Msg
renderByTab tab =
    case tab of
        Installation dbstatus ->
            div []
                [ section [ class "setup-screen" ]
                    (case dbstatus of
                        Checking ->
                            [ text "Checking database..." ]

                        NeedsInstall ->
                            [ h2 [] [ text "Offline Dictionaries Required" ]
                            , p [] [ text "Goldfish operates entirely offline after dictionaries are installed. Press the install button to get started." ]
                            , button
                                [ class "install-btn", onClick InitiateInstall ]
                                [ text "Download & Install (~10MB)" ]
                            ]

                        Installing progressText ->
                            [ h2 [] [ text "Installing Database..." ]
                            , p [ class "progress-text" ] [ text progressText ]
                            , div [ class "spinner" ] []
                            ]

                        Ready ->
                            [ h2 [] [ text "Offline Dictionary Ready" ]
                            ]
                    )
                ]
